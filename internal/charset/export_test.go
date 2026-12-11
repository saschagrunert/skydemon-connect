package charset

import "io"

// XMLReader is xmlReader, for its tests.
func XMLReader(label string, input io.Reader) (io.Reader, error) { return xmlReader(label, input) }

// DecodeTextWith is decodeText, for its tests.
func DecodeTextWith(b []byte, fallback func([]byte) string) string {
	return decodeText(b, fallback)
}
