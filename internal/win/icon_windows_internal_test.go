//go:build windows

package win

import (
	"image"
	"testing"
)

func TestMakeIcon(t *testing.T) {
	t.Parallel()

	h, err := MakeIcon(image.NewNRGBA(image.Rect(0, 0, 16, 16)))
	if err != nil || h == 0 {
		t.Fatalf("icon %x: %v", h, err)
	}

	DestroyIcon(h)

	_, err = MakeIcon(image.NewNRGBA(image.Rect(0, 0, 16, 8)))
	if err == nil {
		t.Error("a non-square image was accepted")
	}
}
