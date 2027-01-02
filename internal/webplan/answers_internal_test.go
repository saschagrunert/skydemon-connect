package webplan

import (
	"encoding/json/v2"
	"flag"
	"maps"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// update writes the answers and pilotlog.json anew: go test
// ./internal/webplan -update. The figures of golden.json stay: they are
// another program's, to check these.
//
//nolint:gochecknoglobals // a test's flag
var update = flag.Bool("update", false, "write the answers and pilotlog.json anew")

// answersFile has the answers of TestAnswers as text, see answerLines.
const answersFile = "testdata/answers.txt"

// The page's calls of the example and of SimBrief plans are answered as
// ever, member by member: what no other test asks for by its name is seen to
// change here.
func TestAnswers(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)

	ofp, err := os.ReadFile("../simbrief/testdata/ofp-ifr.json")
	if err != nil {
		t.Fatal(err)
	}

	answers := []string{}
	ask := func(name string, arg any) {
		out, err := json.Marshal(arg)
		if err != nil {
			t.Fatal(err)
		}

		got, _ := p.Call(name, out, nil)
		answers = append(answers, answerLines(t, name, got))
	}

	openAnswer(t, p)

	_, err = p.simbriefAnswer(SimBriefAnswerArg{Status: http200}, ofp)
	if err != nil {
		t.Fatal(err)
	}

	mine := p.flights[0].Head.ID
	picked := Picks{Altitude: "6500", Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}
	now := exampleNow().UnixMilli()

	ask("list", None{})

	ask("choices", ChoicesArg{Flight: mine, Question: QuestionRoute})
	ask("choices", ChoicesArg{Flight: mine, Question: QuestionAircraft})
	ask("plan", FlightArg{Flight: mine, Now: now})
	ask("plan", FlightArg{Flight: mine, Picks: picked, Now: now})
	ask("skydemon", FlightArg{Flight: mine, Picks: picked, Now: now})
	ask("simbriefLink", SimBriefLinkArg{Flight: mine, Picks: picked, Now: now})
	ask("flightPlan", SimBriefLinkArg{Flight: mine, Picks: picked, Now: now})
	ask("chartsRoute", GroundArg{Flight: mine, Picks: picked})
	ask("shortRoute", GroundArg{Flight: mine, Picks: picked})
	ask("send", SendArg{Flight: mine, Picks: map[string]Picks{mine: picked}})
	ask(
		"send",
		SendArg{Flight: mine, Trip: p.trips[0].Head.ID, Picks: map[string]Picks{mine: picked}},
	)
	ask("trip", TripArg{Trip: p.trips[0].Head.ID})

	for _, f := range p.flights {
		if f.Routes[0].File.SimBrief == nil {
			continue
		}

		ask("plan", FlightArg{Flight: f.Head.ID, Now: now})
		ask("simbriefLink", SimBriefLinkArg{Flight: f.Head.ID, Now: now})
		ask("flightPlan", SimBriefLinkArg{Flight: f.Head.ID, Now: now})
		ask("chartsRoute", GroundArg{Flight: f.Head.ID})
		ask("shortRoute", GroundArg{Flight: f.Head.ID})
		ask("send", SendArg{Flight: f.Head.ID})
		ask("starter", FileArg{f.Routes[0].File.Head.ID})
		ask("aircraft", AircraftPageArg{
			Aircraft: f.Head.Planned.Aircraft, File: f.Routes[0].File.Head.ID,
		})
	}

	ask("aircraft", AircraftPageArg{
		Aircraft: p.flights[0].Head.Planned.Aircraft, Flight: mine, Beside: &picked.Aircraft,
	})

	compareAnswers(t, numbered(strings.Join(answers, "\n")))
}

// numbered is text with a number in the place of each digest an ID is made
// of, see digest, so that a file changed in the example doesn't change every
// line with one.
func numbered(text string) string {
	numbers := map[string]string{}

	return regexp.MustCompile(`([a-z])([0-9a-f]{16})\b`).
		ReplaceAllStringFunc(text, func(id string) string {
			number, ok := numbers[id[1:]]
			if !ok {
				number = "#" + strconv.Itoa(len(numbers)+1)
				numbers[id[1:]] = number
			}

			return id[:1] + number
		})
}

// compareAnswers fails for each line that is only in got or only in
// answersFile.
func compareAnswers(t *testing.T, got string) {
	t.Helper()

	if *update {
		err := os.WriteFile(answersFile, []byte(got), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	b, err := os.ReadFile(answersFile)
	if err != nil {
		t.Fatal(err)
	}

	want := strings.ReplaceAll(string(b), "\r\n", "\n")
	if got == want {
		return
	}

	there, here := strings.Split(want, "\n"), strings.Split(got, "\n")

	for i, line := range there {
		if !slices.Contains(here, line) {
			t.Errorf("%s:%d: no longer %s", answersFile, i+1, line)
		}
	}

	for _, line := range here {
		if !slices.Contains(there, line) {
			t.Errorf("now %s", line)
		}
	}

	t.Errorf("%s isn't what the calls answer: write it anew with -update if it is meant",
		answersFile)
}

// answerLines is an answer as text, a line for each object or list that has
// no other in it, by where it is. Of a path, or the rest of one,
// only the ends are in it, as golden.json has the flights.
func answerLines(t *testing.T, name string, answer []byte) string {
	t.Helper()

	var value any

	err := json.Unmarshal(answer, &value)
	if err != nil {
		t.Fatalf("%s: %s: %v", name, answer, err)
	}

	return strings.Join(append(linesOf(t, name, value), ""), "\n")
}

// linesOf are the lines of the value of the name, see answerLines.
func linesOf(t *testing.T, name string, value any) []string {
	t.Helper()

	var out []string

	switch all := value.(type) {
	case map[string]any:
		if !slices.ContainsFunc(slices.Collect(maps.Values(all)), isNested) {
			break
		}

		for _, key := range slices.Sorted(maps.Keys(all)) {
			out = append(out, linesOf(t, name+"."+key, all[key])...)
		}

		return out
	case []any:
		if !slices.ContainsFunc(all, isNested) {
			break
		}

		if strings.HasSuffix(name, ".path") || strings.HasSuffix(name, ".rest") {
			value = []any{len(all), all[0], all[len(all)-1]}

			break
		}

		for i, one := range all {
			out = append(out, linesOf(t, name+"["+strconv.Itoa(i)+"]", one)...)
		}

		return out
	}

	text, err := json.Marshal(value, json.Deterministic(true))
	if err != nil {
		t.Fatal(err)
	}

	return append(out, name+" "+string(text))
}

// isNested reports whether a value of JSON has others in it.
func isNested(value any) bool {
	switch v := value.(type) {
	case map[string]any:
		return len(v) > 0
	case []any:
		return len(v) > 0
	}

	return false
}
