package webplan

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/peaks"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// testPeaks reads the file of Central Europe of some mountains and passes.
func testPeaks(tb testing.TB, p *Planner, all ...peaks.Peak) {
	tb.Helper()

	data, err := peaks.Encode(terrain.Corner{Lat: 40, Lon: 0}, all)
	if err != nil {
		tb.Fatal(err)
	}

	_, err = p.readPeaks(None{}, data)
	if err != nil {
		tb.Fatal(err)
	}
}

// peaksFor are the names for p's first flight.
func peaksFor(tb testing.TB, p *Planner) PeakNames {
	tb.Helper()

	got, err := p.peakNames(GroundArg{Flight: p.flights[0].Head.ID, Picks: Picks{}})
	if err != nil {
		tb.Fatal(err)
	}

	return got
}

// A mountain is named that makes the ground, and a pass that the way leads
// over, the highest and the best known where several are close to each other.
func TestPeakNames(t *testing.T) {
	t.Parallel()

	p := New("test")
	testOpen(t, p, "stepped.flightplan", steppedFile(t, evenLevels))

	if got := peaksFor(t, p); !slices.Equal(got.Files, []string{"N40E000.gz"}) ||
		len(got.Peaks) > 0 {
		t.Fatalf("%+v", got)
	}

	near, far := onSecond(2900), farOff(3900)
	peak := func(name string, h hill, ft int) peaks.Peak {
		return peaks.Peak{Name: name, Lat: h.Lat, Lon: h.Lon, Ft: ft, IsPass: false, Names: 0}
	}
	pass := func(name string, lat float64, ft, names int) peaks.Peak {
		return peaks.Peak{Name: name, Lat: lat, Lon: 7.58, Ft: ft, IsPass: true, Names: names}
	}

	testPeaks(t, p,
		peak("Twin", near, 2700), peak("Highest", near, 2850),
		peak("Mound", near, 2500), peak("Too high", near, 3250),
		peak("Far off", far, 3900),
		pass("Beside", 50.6, 1500, 9), pass("Known", 50.565, 1300, 2),
		pass("Higher", 50.56, 1400, 1), pass("Lower", 50.56, 1200, 2))

	// Not before there is ground to compare with.
	if got := peaksFor(t, p); len(got.Files) > 0 || len(got.Peaks) > 0 {
		t.Fatalf("%+v", got)
	}

	_, err := p.readTerrain(None{}, testTerrain(t, near, far))
	if err != nil {
		t.Fatal(err)
	}

	got := peaksFor(t, p)
	told := make([]string, 0, len(got.Peaks))

	for _, one := range got.Peaks {
		told = append(told, fmt.Sprintf("%s %d %t", one.Name, one.Ft, one.Pass))
	}

	if text := strings.Join(told, ", "); text != "Highest 2850 false, Known 1300 true" {
		t.Errorf("%s: %+v", text, got.Peaks)
	}

	// Abeam of it, as the line is drawn.
	ground, err := p.groundOf(GroundArg{Flight: p.flights[0].Head.ID, Picks: Picks{}})
	if err != nil {
		t.Fatal(err)
	}

	for _, one := range got.Peaks {
		at, _ := slices.BinarySearch(ground.NM, one.NM)
		if one.NM <= 0 || at == len(ground.NM) || one.Name == "Highest" && ground.Ft[at] != 2900 {
			t.Errorf("%s at %.1f NM", one.Name, one.NM)
		}
	}
}

func TestPeaksDamaged(t *testing.T) {
	t.Parallel()

	p := New("test")
	testOpen(t, p, "stepped.flightplan", steppedFile(t, evenLevels))

	_, err := p.readPeaks(None{}, []byte("none"))
	if err == nil || len(p.peaks) > 0 {
		t.Errorf("%v, %d", err, len(p.peaks))
	}

	_, err = p.peakNames(GroundArg{Flight: "none", Picks: Picks{}})
	if err == nil {
		t.Error("named the mountains of no flight")
	}
}

// BenchmarkPeakNames is the names with the page's own file of Central Europe.
func BenchmarkPeakNames(b *testing.B) {
	p := New("test")
	testOpen(b, p, "ocean.flightplan", []byte(`<DivelementsFlightPlanner>`+
		`<PrimaryRoute Start="N500200.00 E0083400.00" Level="4500">`+
		`<RhumbLineRoute To="N460000.00 E0120000.00" /></PrimaryRoute></DivelementsFlightPlanner>`))
	testPeaks(b, p)

	_, err := p.readTerrain(None{}, testTerrain(b, onSecond(2900)))
	if err != nil {
		b.Fatal(err)
	}

	corner := terrain.Corner{Lat: 40, Lon: 0}
	for i := range 20000 {
		p.peaks[corner] = append(p.peaks[corner], peaks.Peak{
			Name: "A", Lat: 40 + float64(i%200)/10, Lon: float64(i/200) / 5, Ft: 2900,
			IsPass: i%2 == 0, Names: 0,
		})
	}

	for b.Loop() {
		peaksFor(b, p)
	}
}
