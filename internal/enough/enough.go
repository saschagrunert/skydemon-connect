// Package enough tells whether data that others publish, and that the page or the
// app is made of, is there as it was: where a source calls a field otherwise, its
// reader finds nothing of it and sees no error, and it would be missing with
// nobody told. See genairports, genairspace and genplaces.
package enough

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// ErrTooFew is less of something than there has to be.
var ErrTooFew = errors.New("too few, as where a source has changed its form")

// Check compares how many there are of each kind with the least there have to be,
// and returns an ErrTooFew that names all with fewer. A kind without a least may
// have none, and so may one that counts hasn't, as its source wasn't asked.
func Check(counts, least map[string]int) error {
	var few []string

	for _, kind := range slices.Sorted(maps.Keys(counts)) {
		if counts[kind] < least[kind] {
			few = append(few, fmt.Sprintf("%d %s, not %d", counts[kind], kind, least[kind]))
		}
	}

	if len(few) == 0 {
		return nil
	}

	return fmt.Errorf("%w: %s", ErrTooFew, strings.Join(few, "; "))
}
