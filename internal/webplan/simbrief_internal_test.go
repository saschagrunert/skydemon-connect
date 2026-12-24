package webplan

import (
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// The page asks SimBrief for the pilot's plan as SkyDemonConnect does, and
// names itself as that: nothing is sent here.
func TestSimBriefRequest(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		version, user string
		want          SimBriefRequest
	}{
		{"v0.9.0", " test.pilot ", SimBriefRequest{
			URL: "https://www.simbrief.com/api/xml.fetcher.php?client=SkyDemonConnect-0.9.0&" +
				"json=1&username=test.pilot",
			User: "test.pilot",
		}},
		{"dev", "424242", SimBriefRequest{
			URL: "https://www.simbrief.com/api/xml.fetcher.php?client=SkyDemonConnect-dev&" +
				"json=1&userid=424242",
			User: "424242",
		}},
	} {
		got, err := New(tc.version).simbriefRequest(SimBriefUserArg{User: tc.user})
		if err != nil || got != tc.want {
			t.Errorf("%q: %+v, %v, want %+v", tc.user, got, err, tc.want)
		}
	}

	for _, user := range []string{"", " ", "a&b=c", strings.Repeat("a", 200)} {
		_, err := New("").simbriefRequest(SimBriefUserArg{User: user})
		if err == nil || problemOf(err).Code != ProblemSimBriefUser {
			t.Errorf("%q: %v", user, err)
		}
	}
}

// What SimBrief answers opens as a file, one that is asked for again only
// once, and a refusal says which: in its words, else by its status.
func TestSimBriefAnswer(t *testing.T) {
	t.Parallel()

	p := New("v0.9.0")
	f := openAnswer(t, p)

	if again := openAnswer(t, p, `"0.001"`, `"0.002"`); again != f || len(p.files) != 1 ||
		!f.Head.SimulatorOnly || f.Head.Routes != 1 || len(p.flights) != 1 {
		t.Errorf("%+v, %d files, %d flights", f.Head, len(p.files), len(p.flights))
	}

	for _, tc := range []struct {
		why    string
		status int
		body   string
		want   ProblemCode
		detail string
	}{
		{
			"an unknown user", 400, `{"fetch":{"status":"Error: Unknown UserID"}}`,
			ProblemSimBriefUnknownUser, simbrief.ErrUnknownUser.Error(),
		},
		{
			"no plan yet", 400,
			`{"fetch":{"status":"Error: No flight plan on file for the specified user"}}`,
			ProblemSimBriefNoPlan, simbrief.ErrNoPlan.Error(),
		},
		{
			"another refusal", 200, `{"fetch":{"status":"Error: Too many requests"}}`,
			ProblemSimBriefRefused, "SimBrief: Too many requests",
		},
		{"a page of an error", 503, "<html>Sorry</html>", ProblemSimBriefRefused, "status 503"},
		{"an error's answer that is a plan", 500, "", ProblemSimBriefRefused, "status 500"},
		{"no answer of SimBrief's", 200, "<html>Hello</html>", ProblemSimBriefAnswer, ""},
		{"more than any plan", 200, strings.Repeat(" ", simbrief.MaxAnswer+1), ProblemTooLarge, ""},
	} {
		body := tc.body
		if body == "" {
			body = string(exampleAnswer(t))
		}

		_, err := p.simbriefAnswer(
			SimBriefAnswerArg{Status: tc.status}, []byte(body))
		if err == nil {
			t.Errorf("%s: opened", tc.why)

			continue
		}

		got := problemOf(err)
		if got.Code != tc.want || (tc.detail != "" && got.Detail != tc.detail) ||
			(tc.want == ProblemTooLarge) != (got.Max != nil) {
			t.Errorf("%s: %+v, want %s, %s", tc.why, got, tc.want, tc.detail)
		}
	}

	if len(p.files) != 1 {
		t.Errorf("%d files", len(p.files))
	}
}
