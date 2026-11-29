// Package icon draws the tray icon: a coloured disc with a white glyph, an
// "ownship" arrow, a ring or a cross, antialiased, at any size.
package icon

import (
	"image"
	"math"
)

const (
	supersample  = 4    // samples per pixel and axis
	discRadius   = 0.96 // in unit coordinates
	channelMax   = 255
	roundingBias = 0.5
	redShift     = 16
	greenShift   = 8
	// crossHalfLength and crossHalfWidth size each bar of the cross, in
	// unit coordinates along and across it.
	crossHalfLength = 0.56
	crossHalfWidth  = 0.14
	// ringInner and ringOuter are the ring's radii, in unit coordinates:
	// about two pixels wide at 16 px.
	ringInner = 0.34
	ringOuter = 0.6
)

// Glyph is the white shape on the disc.
type Glyph int

const (
	// Arrow is the "ownship" chevron, pointing up.
	Arrow Glyph = iota
	// Cross is an X, for a problem: not only its colour tells it from the
	// arrow, for those who can't tell red from green.
	Cross
	// Ring is a circle, for waiting: grey and green are about as dark,
	// and the arrow would tell neither from the other.
	Ring
)

// RGB is a colour as 0xRRGGBB.
type RGB uint32

// The colours of the app's states: sending, waiting and failed.
const (
	Green RGB = 0x2E9E4F
	Grey  RGB = 0x8A9099
	Red   RGB = 0xD23C3C
)

// R returns the red channel.
func (c RGB) R() uint8 { return uint8(c >> redShift & channelMax) }

// G returns the green channel.
func (c RGB) G() uint8 { return uint8(c >> greenShift & channelMax) }

// B returns the blue channel.
func (c RGB) B() uint8 { return uint8(c & channelMax) }

// arrow returns a navigation chevron in unit coordinates (-1..1, y down).
func arrow() [4][2]float64 {
	return [4][2]float64{{0, -0.62}, {0.46, 0.52}, {0, 0.26}, {-0.46, 0.52}}
}

// inCross reports whether (x, y) is on the cross: one of its two bars,
// diagonal through the centre.
func inCross(x, y float64) bool {
	along, across := (x+y)/math.Sqrt2, (x-y)/math.Sqrt2

	onBar := func(l, w float64) bool {
		return math.Abs(l) <= crossHalfLength && math.Abs(w) <= crossHalfWidth
	}

	return onBar(along, across) || onBar(across, along)
}

// inGlyph reports whether (x, y) is on g.
func inGlyph(x, y float64, g Glyph) bool {
	switch g {
	case Cross:
		return inCross(x, y)
	case Ring:
		r := math.Hypot(x, y)

		return r >= ringInner && r <= ringOuter
	case Arrow:
	}

	a := arrow()

	return inPolygon(x, y, a[:])
}

func inPolygon(x, y float64, p [][2]float64) bool {
	inside := false

	for i, j := 0, len(p)-1; i < len(p); j, i = i, i+1 {
		xi, yi, xj, yj := p[i][0], p[i][1], p[j][0], p[j][1]
		if (yi > y) != (yj > y) && x < (xj-xi)*(y-yi)/(yj-yi)+xi {
			inside = !inside
		}
	}

	return inside
}

// toUnit maps sub-sample sub of pixel p to unit coordinates (-1..1).
func toUnit(p, sub, size int) float64 {
	const span = 2 // from -1 to 1

	return (float64(p)+(float64(sub)+roundingBias)/supersample)/float64(size)*span - 1
}

// coverage returns the share of pixel (x, y) covered by the disc and the
// share of the disc's part that is the glyph.
func coverage(x, y, size int, glyph Glyph) (float64, float64) {
	var inDisc, onGlyph int

	for sy := range supersample {
		for sx := range supersample {
			u := toUnit(x, sx, size)
			v := toUnit(y, sy, size)

			if math.Hypot(u, v) > discRadius {
				continue
			}

			inDisc++

			if inGlyph(u, v, glyph) {
				onGlyph++
			}
		}
	}

	if inDisc == 0 {
		return 0, 0
	}

	return float64(inDisc) / (supersample * supersample), float64(onGlyph) / float64(inDisc)
}

// Render returns the icon at size×size pixels, in colour c with glyph g,
// with straight alpha.
func Render(size int, c RGB, g Glyph) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))

	for y := range size {
		for x := range size {
			a, w := coverage(x, y, size, g)
			if a == 0 {
				continue
			}

			mix := func(ch uint8) uint8 { return uint8(float64(ch)*(1-w) + channelMax*w + roundingBias) }
			i := img.PixOffset(x, y)
			img.Pix[i], img.Pix[i+1], img.Pix[i+2] = mix(c.R()), mix(c.G()), mix(c.B())
			img.Pix[i+3] = uint8(a*channelMax + roundingBias)
		}
	}

	return img
}
