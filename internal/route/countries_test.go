package route_test

import (
	"fmt"
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// A route of few countries keeps them all, in its order; one of more
// keeps those of the most points, in its order, the first ones of as many.
func TestBusiest(t *testing.T) {
	t.Parallel()

	kept, left := route.Busiest([][]string{{"DE"}, nil, {"DE", "AT"}, {"AT"}, {"CH"}})
	if !slices.Equal(kept, []string{"DE", "AT", "CH"}) || left != nil {
		t.Errorf("few: %v %v", kept, left)
	}

	// The first country of one point, then MaxCountries+1 of two each,
	// and the last of three.
	each := [][]string{{"A0"}}

	for i := 1; i <= route.MaxCountries+1; i++ {
		c := fmt.Sprintf("A%d", i)
		each = append(each, []string{c}, []string{c})
	}

	each = append(each, []string{"Z"}, []string{"Z"}, []string{"Z"})

	kept, left = route.Busiest(each)

	var want []string
	for i := 1; i < route.MaxCountries; i++ {
		want = append(want, fmt.Sprintf("A%d", i))
	}

	leftWant := []string{
		"A0", fmt.Sprintf("A%d", route.MaxCountries), fmt.Sprintf("A%d", route.MaxCountries+1),
	}
	if !slices.Equal(kept, append(want, "Z")) || !slices.Equal(left, leftWant) {
		t.Errorf("many: %v, left %v", kept, left)
	}
}
