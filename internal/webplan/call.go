package webplan

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"runtime/debug"

	"github.com/saschagrunert/skydemon-connect/internal/peaks"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

// Planner answers the page's calls. It is for one caller at a time, as a
// page is.
type Planner struct {
	version string

	// files are the open files, as opened, and kept the kept aircraft.
	files []*opened
	kept  []*craft
	// places are the airports read last, nil before.
	places *places
	// geoNames are the places towns are named by, nil before they are read.
	geoNames *geoNames
	// known are the names of points of files opened, also on another day.
	known *knownNames
	// mine is what the pilot has typed in and picked, see Mine.
	mine Mine
	// forecasts are the answers of Open-Meteo kept, the newest first.
	forecasts []*winds
	// reports are the METARs and TAFs kept, see reports.go.
	reports map[reportKey]*report
	// ground is what was read of the terrain.
	ground terrain.Ground
	// sky is what was read of the airspace, by the corners of its tiles.
	sky map[terrain.Corner]*skyTile
	// peaks are the mountains and passes read, likewise.
	peaks map[terrain.Corner][]peaks.Peak
	// flights and trips are what files, kept and places make, see regroup.
	flights []*flight
	trips   []journey

	calls map[string]handler
}

// New makes a Planner of the version of SkyDemonConnect, e.g. "v0.9.0",
// with nothing open.
func New(version string) *Planner {
	return &Planner{
		version:  version,
		files:    nil,
		kept:     nil,
		places:   nil,
		geoNames: nil,
		known:    &knownNames{Points: nil, Own: nil},
		mine: Mine{
			Distances: nil,
			Runways:   nil,
			Rates:     nil,
			Prices:    nil,
			Powers:    nil,
			Minima:    nil,
		},
		forecasts: nil,
		reports:   map[reportKey]*report{},
		ground:    terrain.Ground{},
		sky:       map[terrain.Corner]*skyTile{},
		peaks:     map[terrain.Corner][]peaks.Peak{},
		flights:   nil,
		trips:     nil,
		calls:     calls(),
	}
}

// handler answers a call: its argument as JSON and the bytes that came with
// it in, the answer, a type of contract.go, and the bytes that go with it
// out.
type handler func(p *Planner, arg, data []byte) (any, []byte, error)

// calls are the calls by their names, Calls in web/planner.d.ts.
func calls() map[string]handler {
	out := weatherCalls()
	maps.Copy(out, map[string]handler{
		"version": plain((*Planner).versionOf),

		"open":    reads((*Planner).open),
		"close":   plain((*Planner).closeFile),
		"list":    plain((*Planner).list),
		"keep":    writes((*Planner).keep),
		"restore": reads((*Planner).restore),
		"forget":  plain((*Planner).forget),

		"backup":        writes((*Planner).backup),
		"readBackup":    reads((*Planner).readBackup),
		"restoreBackup": reads((*Planner).restoreBackup),

		"skydemon":  writes((*Planner).skydemon),
		"send":      writes((*Planner).send),
		"wayBack":   writes((*Planner).wayBack),
		"sketch":    plain((*Planner).sketch),
		"reroute":   writes((*Planner).reroute),
		"find":      plain((*Planner).find),
		"pointAt":   plain((*Planner).pointAt),
		"routeText": plain((*Planner).routeText),
		"suggest":   plain((*Planner).suggest),
		"paste":     writes((*Planner).paste),
		"names":     plain((*Planner).names),
		"remember":  plain((*Planner).remember),
		"mine":      plain((*Planner).takeMine),

		"plan":    plain((*Planner).plan),
		"choices": plain((*Planner).choices),
		"hours":   plain(large((*Planner).hours)),
		"trip":    plain((*Planner).trip),

		"simbriefRequest": plain((*Planner).simbriefRequest),
		"simbriefAnswer":  reads((*Planner).simbriefAnswer),
		"simbriefLink":    plain((*Planner).simbriefLink),
		"flightPlan":      plain((*Planner).flightPlan),
		"chartsRoute":     plain((*Planner).chartsRoute),
		"shortRoute":      plain((*Planner).shortRoute),
		"airports":        reads((*Planner).airports),
		"towns":           reads((*Planner).towns),
		"terrain":         reads((*Planner).readTerrain),
		"ground":          plain((*Planner).groundOf),
		"airspace":        reads((*Planner).readAirspace),
		"spaces":          plain((*Planner).spacesOf),
		"peaks":           reads((*Planner).readPeaks),
		"peakNames":       plain((*Planner).peakNames),
		"map":             plain((*Planner).mapOf),
		"drawnAir":        plain((*Planner).drawnAir),
		"notamWay":        plain((*Planner).notamWay),
		"notamSpaces":     plain((*Planner).notamSpaces),
		"aircraft":        plain(large((*Planner).aircraft)),
		"starter":         writes((*Planner).starter),
	})

	return out
}

// weatherCalls are those of calls about the weather.
func weatherCalls() map[string]handler {
	return map[string]handler{
		"windsRequest":        plain((*Planner).windsRequest),
		"winds":               reads((*Planner).winds),
		"fieldWinds":          reads((*Planner).fieldWinds),
		"report":              reads((*Planner).report),
		"destinationsRequest": plain((*Planner).destinationsRequest),
		"destinations":        reads((*Planner).destinations),
	}
}

// plain is a call of JSON only, answered by method.
func plain[A, R any](method func(*Planner, A) (R, error)) handler {
	return func(p *Planner, arg, _ []byte) (any, []byte, error) {
		var a A

		err := readArg(arg, &a)
		if err != nil {
			return nil, nil, err
		}

		out, err := method(p, a)

		return out, nil, err
	}
}

// large is method as plain takes it, for an argument that is too large to
// pass on as a copy.
func large[A, R any](method func(*Planner, *A) (R, error)) func(*Planner, A) (R, error) {
	return func(p *Planner, a A) (R, error) { return method(p, &a) }
}

// reads is a call that takes a file's bytes, answered by method.
func reads[A, R any](method func(*Planner, A, []byte) (R, error)) handler {
	return func(p *Planner, arg, data []byte) (any, []byte, error) {
		var a A

		err := readArg(arg, &a)
		if err != nil {
			return nil, nil, err
		}

		out, err := method(p, a, data)

		return out, nil, err
	}
}

// writes is a call that gives a file's bytes, answered by method.
func writes[A, R any](method func(*Planner, A) (R, []byte, error)) handler {
	return func(p *Planner, arg, _ []byte) (any, []byte, error) {
		var a A

		err := readArg(arg, &a)
		if err != nil {
			return nil, nil, err
		}

		return method(p, a)
	}
}

// readArg reads a call's argument into to. One with a key the call doesn't
// know is an error too, as it would be left out unseen.
func readArg(arg []byte, to any) error {
	if tooDeep(arg) {
		return problem(ProblemBadCall, errTooDeep.Error())
	}

	err := json.Unmarshal(arg, to, json.RejectUnknownMembers(true))
	if err != nil {
		return problem(ProblemBadCall, err.Error())
	}

	return nil
}

// failed is the answer of a call that failed.
type failed struct {
	Error Problem `json:"error"`
}

// MaxFile is the most bytes that a call reads of a file of any kind: SimBrief's
// answers are the largest. A larger one can be cut to a byte more, which is
// enough to tell that it is too large.
const MaxFile = simbrief.MaxAnswer

// Call answers the call name with arg, its argument as JSON, and data, the
// content of the file of a call that takes one, which it may keep. It
// returns the answer as JSON, of the call's type in contract.go or a
// failed's, and the content of the file of a call that makes one.
func (p *Planner) Call(name string, arg, data []byte) ([]byte, []byte) {
	out, file, err := p.answer(name, arg, data)
	if err != nil {
		out, file = failed{Error: problemOf(err)}, nil
	}

	b, err := marshal(out)
	if err != nil {
		// Of these types only a number that is none can fail, e.g. of a
		// division by 0: a mistake of ours, told as one.
		file = nil
		b, _ = marshal(failed{Error: problemOf(err)})
	}

	return b, file
}

// marshal is v as JSON. A text that isn't UTF-8, e.g. of a damaged file in
// an error's text, is mended instead of failing the answer.
func marshal(v any) ([]byte, error) {
	b, err := json.Marshal(v, jsontext.AllowInvalidUTF8(true))
	if err != nil {
		return nil, fmt.Errorf("answer: %w", err)
	}

	return b, nil
}

// answer is Call's before it is JSON. A panic is told as an error: it would
// stop the whole WebAssembly, and with it the page, until it is loaded
// anew.
func (p *Planner) answer(name string, arg, data []byte) (any, []byte, error) {
	handle, ok := p.calls[name]
	if !ok {
		return nil, nil, problem(ProblemBadCall, "no call "+name)
	}

	var (
		out  any
		file []byte
		err  error
	)

	func() {
		defer func() {
			if r := recover(); r != nil {
				err = fmt.Errorf("%w: %v\n%s", errPanic, r, debug.Stack())
			}
		}()

		out, file, err = handle(p, arg, data)
	}()

	return out, file, err
}

var errPanic = errors.New("panic")

// problemError is a Problem as an error: what a call returns that fails for
// a reason the page can tell the pilot.
type problemError struct{ Problem }

// Error is for a test and a bug report.
func (e *problemError) Error() string { return string(e.Code) + ": " + e.Detail }

// problem is a Problem of the code, about no file, with what Go says of it.
func problem(code ProblemCode, detail string) *problemError {
	return &problemError{Problem{Code: code, File: "", Max: nil, Detail: detail}}
}

// problemOf is err as the page gets it: any error but a problemError is a
// mistake of ours.
func problemOf(err error) Problem {
	if e, ok := errors.AsType[*problemError](err); ok {
		return e.Problem
	}

	return problem(ProblemInternal, err.Error()).Problem
}

// versionOf answers version.
func (p *Planner) versionOf(None) (Version, error) {
	return Version{Version: p.version}, nil
}
