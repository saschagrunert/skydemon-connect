package charset

import "io"

// XMLReader is xmlReader, for its tests.
func XMLReader(label string, input io.Reader) (io.Reader, error) { return xmlReader(label, input) }
