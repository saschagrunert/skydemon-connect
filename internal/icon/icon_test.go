package icon_test

import (
	"image/color"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/icon"
)

func TestRGB(t *testing.T) {
	t.Parallel()

	if c := icon.Green; c.R() != 0x2E || c.G() != 0x9E || c.B() != 0x4F {
		t.Errorf("green: %x %x %x", c.R(), c.G(), c.B())
	}
}

func TestRender(t *testing.T) {
	t.Parallel()

	for _, size := range []int{16, 20, 24, 32, 48, 256} {
		img := icon.Render(size, icon.Green, icon.Arrow)
		if b := img.Bounds(); b.Dx() != size || b.Dy() != size {
			t.Fatalf("%d: bounds %v", size, b)
		}

		if img.NRGBAAt(0, 0).A != 0 {
			t.Errorf("%d: corner not transparent", size)
		}

		if c := img.NRGBAAt(size/2, size/2); c.R < 200 || c.G < 200 || c.B < 200 || c.A != 255 {
			t.Errorf("%d: centre should be the white arrow, got %v", size, c)
		}

		// Below the arrow's notch the disc colour shows.
		if c := img.NRGBAAt(size/2, size*7/8); c.A < 200 || c.G < 0x80 || c.R > 0x60 {
			t.Errorf("%d: disc should be green, got %v", size, c)
		}
	}
}

// The cross is white at its centre and on all four arms. Its upper arms
// are beside the arrow, where the arrow leaves the disc red: the two differ
// by shape, not only by colour.
func TestRenderCross(t *testing.T) {
	t.Parallel()

	white := func(c color.NRGBA) bool { return c.R > 200 && c.G > 200 && c.B > 200 && c.A == 255 }

	// The tray's sizes: 256 is the app icon's, always the arrow.
	for _, size := range []int{16, 20, 24, 32, 48} {
		cross := icon.Render(size, icon.Red, icon.Cross)
		arrow := icon.Render(size, icon.Red, icon.Arrow)

		if c := cross.NRGBAAt(size/2, size/2); !white(c) {
			t.Errorf("%d: centre should be the white cross, got %v", size, c)
		}

		// The arms at unit (±0.31, ±0.31); the arrow only covers the lower
		// ones.
		near, far := size*345/1000, size*655/1000

		for _, arm := range []struct {
			name    string
			x, y    int
			onArrow bool
		}{
			{"upper left", near, near, false},
			{"upper right", far, near, false},
			{"lower left", near, far, true},
			{"lower right", far, far, true},
		} {
			if c := cross.NRGBAAt(arm.x, arm.y); !white(c) {
				t.Errorf("%d: the cross's %s arm should be white, got %v", size, arm.name, c)
			}

			if c := arrow.NRGBAAt(arm.x, arm.y); !arm.onArrow && (white(c) || c.R < 0x80) {
				t.Errorf("%d: beside the arrow, at the %s arm, should be red, got %v",
					size, arm.name, c)
			}
		}
	}
}

// The ring is white around the centre, which shows the disc's colour, as
// does the tip of the arrow, which the ring stays clear of.
func TestRenderRing(t *testing.T) {
	t.Parallel()

	white := func(c color.NRGBA) bool { return c.R > 200 && c.G > 200 && c.B > 200 && c.A == 255 }
	grey := func(c color.NRGBA) bool {
		return c.A == 255 && c.R == icon.Grey.R() && c.G == icon.Grey.G() && c.B == icon.Grey.B()
	}

	for _, size := range []int{16, 20, 24, 32, 48} {
		ring := icon.Render(size, icon.Grey, icon.Ring)

		if c := ring.NRGBAAt(size/2, size/2); white(c) {
			t.Errorf("%d: centre should be grey, got %v", size, c)
		}

		// At unit radius 0.47, on each side.
		near, far := size*265/1000, size*735/1000

		for _, p := range [][2]int{{size / 2, near}, {size / 2, far}, {near, size / 2}, {far, size / 2}} {
			if c := ring.NRGBAAt(p[0], p[1]); !white(c) {
				t.Errorf("%d: the ring at %v should be white, got %v", size, p, c)
			}
		}

		// Near the disc's edge, outside the ring.
		if c := ring.NRGBAAt(size/2, size*85/100); !grey(c) {
			t.Errorf("%d: outside the ring should be grey, got %v", size, c)
		}
	}
}
