package main

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"

	"github.com/saschagrunert/skydemon-connect/internal/icon"
)

const opaque = 255

// blue is the page's own, see --blue in web/style/base.css: the app's icon
// is green.
const blue icon.RGB = 0x0B76C4

// icons are the page's, by their names, each a PNG of the app's own icon,
// but in blue:
// icon-*, the disc alone, for tabs and where a system draws icons as they
// are; touch-*, for the home screens of iPhones (180) and iPads (167 and
// 152), and maskable-*, for Android's, on the disc's colour up to the
// edges, as those systems cut their own shape out of it, and iOS makes
// what is transparent black. The arrow is well within the middle that
// each of them leaves.
func icons() files {
	made := files{}
	// Each size once, as drawing takes longest.
	drawn := map[int]*image.NRGBA{}

	for _, kind := range []struct {
		name  string
		whole bool
		sizes []int
	}{
		{"icon", false, []int{32, 192, 512}},
		{"maskable", true, []int{192, 512}},
		{"touch", true, []int{152, 167, 180}},
	} {
		for _, size := range kind.sizes {
			if drawn[size] == nil {
				drawn[size] = icon.Render(size, blue, icon.Arrow)
			}

			made[fmt.Sprintf("icons/%s-%d.png", kind.name, size)] = iconPNG(drawn[size], kind.whole)
		}
	}

	return made
}

// iconPNG is the icon img, whole for one without transparent corners.
func iconPNG(img *image.NRGBA, whole bool) []byte {
	if whole {
		c := color.NRGBA{R: blue.R(), G: blue.G(), B: blue.B(), A: opaque}
		filled := image.NewNRGBA(img.Bounds())
		draw.Draw(filled, filled.Bounds(), image.NewUniform(c), image.Point{}, draw.Src)
		draw.Draw(filled, filled.Bounds(), img, image.Point{}, draw.Over)
		img = filled
	}

	var b bytes.Buffer

	// Neither the image nor the buffer can fail.
	_ = png.Encode(&b, img)

	return b.Bytes()
}
