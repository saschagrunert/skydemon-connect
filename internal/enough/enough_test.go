package enough_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/enough"
)

func TestCheck(t *testing.T) {
	t.Parallel()

	least := map[string]int{"airfields": 3, "aids": 2, "not asked for": 5}

	err := enough.Check(map[string]int{"airfields": 3, "aids": 9, "others": 0}, least)
	if err != nil {
		t.Error(err)
	}

	err = enough.Check(map[string]int{"airfields": 2, "aids": 0, "others": 0}, least)
	if !errors.Is(err, enough.ErrTooFew) ||
		!strings.HasSuffix(err.Error(), ": 0 aids, not 2; 2 airfields, not 3") {
		t.Errorf("%v", err)
	}
}
