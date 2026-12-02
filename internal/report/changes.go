package report

import (
	"slices"
	"sync"
)

// AppendNew is errs with err, unless one of errs says the same.
func AppendNew(errs []error, err error) []error {
	if slices.ContainsFunc(errs, func(e error) bool { return e.Error() == err.Error() }) {
		return errs
	}

	return append(errs, err)
}

// Changes tells a text, e.g. of a naming's error, from the last one, so
// that one that comes again and again is logged once. Its zero value is
// ready, with "" as the last.
type Changes struct {
	mu   sync.Mutex
	last string
}

// Changed notes text as the last, and reports whether it is another than
// before.
func (c *Changes) Changed(text string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	changed := text != c.last
	c.last = text

	return changed
}
