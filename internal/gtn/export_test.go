package gtn

import "log"

// New returns a Writer into dir, unchecked.
func New(dir string, l *log.Logger) *Writer { return NewChecked(dir, nil, l) }
