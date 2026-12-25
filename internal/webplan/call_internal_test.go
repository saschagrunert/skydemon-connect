package webplan

import (
	"encoding/json/v2"
	"math"
	"testing"
)

// problemOfCall is the Problem p answers the call with, nil without one.
func problemOfCall(t *testing.T, p *Planner, name, arg string) *Problem {
	t.Helper()

	answer, file := p.Call(name, []byte(arg), nil)
	if file != nil {
		t.Errorf("%s: a file of %d bytes", name, len(file))
	}

	var got struct {
		Error *Problem `json:"error"`
	}

	err := json.Unmarshal(answer, &got)
	if err != nil {
		t.Fatalf("%s: %s: %v", name, answer, err)
	}

	return got.Error
}

// A call answers with JSON, its lists empty rather than null, and one that
// fails with a problem: also one the page made a mistake in, or that
// panicked, which never takes the page's WebAssembly down.
func TestCall(t *testing.T) {
	t.Parallel()

	p := New("v0.9.0")

	if got, _ := p.Call("version", []byte(`{}`), nil); string(got) != `{"version":"v0.9.0"}` {
		t.Errorf("version: %s", got)
	}

	want := `{"files":[],"flights":[],"trips":[],"aircraft":[],"towns":false}`
	if got, _ := p.Call("list", []byte(`{}`), nil); string(got) != want {
		t.Errorf("list: %s, want %s", got, want)
	}

	// Also an answer that isn't JSON, and a text that isn't UTF-8.
	p.calls["inf"] = func(*Planner, []byte, []byte) (any, []byte, error) {
		return Fuel{Unit: "L", Usable: math.Inf(1)}, []byte("file"), nil
	}
	p.calls["latin"] = func(*Planner, []byte, []byte) (any, []byte, error) {
		return nil, nil, problem(ProblemDamaged, "K\xf6ln")
	}
	p.calls["panics"] = func(*Planner, []byte, []byte) (any, []byte, error) { panic("oh") }

	for _, tc := range []struct {
		name, arg string
		want      ProblemCode
	}{
		{"nothing", `{}`, ProblemBadCall},
		{"list", ``, ProblemBadCall},
		{"close", `{"file":1}`, ProblemBadCall},
		{"close", `{"File":"a"}`, ProblemBadCall},
		{"close", `{"file":"a"}`, ProblemGone},
		{"plan", `{"flight":"a","picks":{"altitude":"6500"},"now":0}`, ProblemGone},
		{"trip", `{"trip":"a","picks":{}}`, ProblemGone},
		{"keep", `{"aircraft":"a"}`, ProblemGone},
		{"starter", `{"file":"a"}`, ProblemGone},
		{"panics", `{}`, ProblemInternal},
		{"inf", `{}`, ProblemInternal},
		{"latin", `{}`, ProblemDamaged},
	} {
		if got := problemOfCall(t, p, tc.name, tc.arg); got == nil || got.Code != tc.want {
			t.Errorf("%s %s: %+v, want %s", tc.name, tc.arg, got, tc.want)
		}
	}
}

// A path's places are lists, as the drawing takes them.
func TestPathPointJSON(t *testing.T) {
	t.Parallel()

	got, err := json.Marshal([]PathPoint{{NM: 1.5, Ft: 197, Min: 2, Fuel: 0.25, Phase: PhaseClimb}})
	if want := `[[1.5,197,2,0.25,"climb"]]`; err != nil || string(got) != want {
		t.Errorf("%s, %v, want %s", got, err, want)
	}
}
