package simfixes_test

import (
	"bytes"
	"compress/gzip"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
)

// gzipped is b compressed.
func gzipped(tb testing.TB, b []byte) []byte {
	tb.Helper()

	var out bytes.Buffer

	w := gzip.NewWriter(&out)

	_, err := w.Write(b)
	if err == nil {
		err = w.Close()
	}

	if err != nil {
		tb.Fatal(err)
	}

	return out.Bytes()
}

func TestFileRoundTrip(t *testing.T) {
	t.Parallel()

	fixes := []simfixes.Fix{
		fix(t, simfixes.VOR, "TST", 47.2116251, 11.8965689),
		fix(t, simfixes.VOR, "AB", -33.5, -179.9999999),
	}

	var b bytes.Buffer

	err := simfixes.Write(&b, fixes)
	if err != nil {
		t.Fatal(err)
	}

	got, err := simfixes.Read(&b, simfixes.VOR)
	if err != nil || len(got) != 2 || got[0] != fixes[0] || got[1] != fixes[1] {
		t.Errorf("%+v, %v", got, err)
	}
}

// A file that isn't one, cut short, or without any fix, is an error; a
// record that isn't a fix is skipped.
func TestReadDamaged(t *testing.T) {
	t.Parallel()

	var b bytes.Buffer

	err := simfixes.Write(&b, []simfixes.Fix{fix(t, simfixes.NDB, "AB", 50, 7)})
	if err != nil {
		t.Fatal(err)
	}

	whole := b.Bytes()

	unzipped := bytes.NewReader(whole)

	r, err := gzip.NewReader(unzipped)
	if err != nil {
		t.Fatal(err)
	}

	var raw bytes.Buffer

	_, err = raw.ReadFrom(r)
	if err != nil {
		t.Fatal(err)
	}

	record := raw.Bytes()[8:]
	// A record of a lower-case ident, then the good one.
	bad := append([]byte(nil), record...)
	bad[8] = 'a'
	skipped := append(append(append([]byte(nil), raw.Bytes()[:8]...), bad...), record...)

	got, err := simfixes.Read(bytes.NewReader(gzipped(t, skipped)), simfixes.NDB)
	if err != nil || len(got) != 1 || got[0].Ident() != "AB" {
		t.Errorf("skipped: %+v, %v", got, err)
	}

	for name, data := range map[string][]byte{
		"not gzip":   []byte("SDCFIX1\n"),
		"no magic":   gzipped(t, []byte("AIRPORTS")),
		"short":      gzipped(t, []byte("SDC")),
		"cut short":  gzipped(t, raw.Bytes()[:len(raw.Bytes())-1]),
		"none":       gzipped(t, raw.Bytes()[:8]),
		"none valid": gzipped(t, append(append([]byte(nil), raw.Bytes()[:8]...), bad...)),
	} {
		got, err := simfixes.Read(bytes.NewReader(data), simfixes.NDB)
		if err == nil {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// No more records are read than fixes are kept, also of those that aren't
// fixes: a file that unzips to far more, e.g. as it is damaged, isn't read
// to its end.
func TestReadBounded(t *testing.T) {
	t.Parallel()

	var b bytes.Buffer

	err := simfixes.Write(&b, []simfixes.Fix{fix(t, simfixes.NDB, "AB", 50, 7)})
	if err != nil {
		t.Fatal(err)
	}

	r, err := gzip.NewReader(&b)
	if err != nil {
		t.Fatal(err)
	}

	var raw bytes.Buffer

	_, err = raw.ReadFrom(r)
	if err != nil {
		t.Fatal(err)
	}

	head, good := raw.Bytes()[:8], raw.Bytes()[8:]
	bad := append([]byte(nil), good...)
	bad[8] = 'a'

	// Three records that aren't fixes, then the fix.
	data := gzipped(t, append(append(append([]byte(nil), head...), bytes.Repeat(bad, 3)...),
		good...))

	got, err := simfixes.ReadAtMost(bytes.NewReader(data), simfixes.NDB, 4)
	if err != nil || len(got) != 1 {
		t.Errorf("4 at most: %+v, %v", got, err)
	}

	got, err = simfixes.ReadAtMost(bytes.NewReader(data), simfixes.NDB, 3)
	if err == nil {
		t.Errorf("3 at most: %+v", got)
	}
}

// Reading never panics, and gives fixes only.
func FuzzRead(f *testing.F) {
	var b bytes.Buffer

	_ = simfixes.Write(&b, []simfixes.Fix{fix(f, simfixes.Waypoint, "TESTA", 47.2, 11.9)})
	f.Add(b.Bytes())
	f.Add([]byte{})

	f.Fuzz(func(t *testing.T, data []byte) {
		fixes, err := simfixes.Read(bytes.NewReader(data), simfixes.Waypoint)
		if err != nil {
			return
		}

		for _, got := range fixes {
			again, ok := simfixes.New(got.Kind(), got.Ident(), got.Region(), got.Lat(), got.Lon())
			if !ok || again != got {
				t.Errorf("not a fix: %+v", got)
			}
		}
	})
}
