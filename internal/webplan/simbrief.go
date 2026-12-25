package webplan

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// client is how the page names itself to SimBrief, in each request's
// client=, as SkyDemonConnect does, see its simbriefAppOf, e.g.
// "SkyDemonConnect-0.9.0".
func (p *Planner) client() string {
	return "SkyDemonConnect-" + strings.TrimPrefix(p.version, "v")
}

// simbriefRequest answers simbriefRequest.
func (p *Planner) simbriefRequest(arg SimBriefUserArg) (SimBriefRequest, error) {
	user, err := simbrief.ParseUser(arg.User)
	if err != nil {
		return SimBriefRequest{}, problem(ProblemSimBriefUser, err.Error())
	}

	return SimBriefRequest{
		URL:  simbrief.LatestURL(user, p.client()),
		User: strings.TrimSpace(arg.User),
	}, nil
}

// simbriefAnswer answers simbriefAnswer. SimBrief says why it refuses in
// the body of an answer of another status, as of one of 200.
func (p *Planner) simbriefAnswer(arg SimBriefAnswerArg, data []byte) (Opened, error) {
	_, err := simbriefPlan(data)

	refused, ok := errors.AsType[*problemError](err)
	if arg.Status != http200 && (!ok || refused.Code == ProblemSimBriefAnswer) {
		return Opened{}, problem(ProblemSimBriefRefused, fmt.Sprintf("status %d", arg.Status))
	}

	if err != nil {
		return Opened{}, err
	}

	return p.openData("", data)
}

// http200 is the status of an answer that isn't an error: net/http's would
// bring all of it into the page's binary.
const http200 = 200

// savedPlan is the plan of an answer of SimBrief's in any of the forms a
// file may have it, see answerJSON. An error is a problemError.
func savedPlan(data []byte) (*simbrief.Plan, error) {
	text, err := answerJSON(data)
	if err != nil {
		return nil, problem(ProblemSimBriefAnswer, err.Error())
	}

	return simbriefPlan(text)
}

// simbriefPlan is the plan of SimBrief's JSON. An error is a problemError.
func simbriefPlan(data []byte) (*simbrief.Plan, error) {
	if len(data) > simbrief.MaxAnswer {
		err, most := problem(ProblemTooLarge, "a SimBrief plan"), simbrief.MaxAnswer
		err.Max = &most

		return nil, err
	}

	if tooDeep(data) {
		return nil, problem(ProblemSimBriefAnswer, errTooDeep.Error())
	}

	plan, err := simbrief.DecodePlan(data)

	switch {
	case err == nil:
		return plan, nil
	case errors.Is(err, simbrief.ErrUnknownUser):
		return nil, problem(ProblemSimBriefUnknownUser, err.Error())
	case errors.Is(err, simbrief.ErrNoPlan):
		return nil, problem(ProblemSimBriefNoPlan, err.Error())
	case errors.Is(err, simbrief.ErrRefused):
		return nil, problem(ProblemSimBriefRefused, err.Error())
	}

	return nil, problem(ProblemSimBriefAnswer, err.Error())
}

// simbriefFile is the open SimBrief plan of the ID.
func (p *Planner) simbriefFile(id string) (*opened, error) {
	f, err := p.fileOf(id)
	if err != nil {
		return nil, err
	}

	if f.SimBrief == nil {
		return nil, problem(ProblemGone, "file "+id+" is no SimBrief plan")
	}

	return f, nil
}

// simbriefFiles are the open SimBrief plans, the one SimBrief made last
// first, of two made at once the one opened last.
func (p *Planner) simbriefFiles() []*opened {
	var out []*opened

	for _, f := range slices.Backward(p.files) {
		if f.SimBrief != nil {
			out = append(out, f)
		}
	}

	slices.SortStableFunc(out, func(a, b *opened) int {
		return b.SimBrief.Generated.Compare(a.SimBrief.Generated)
	})

	return out
}
