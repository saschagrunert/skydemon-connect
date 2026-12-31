package simbriefimport

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// An import of the pilot's, of the plan simbrief.FileName holds already
// but changed in SkyDemon since, e.g. its fuel or payload, or with a route
// of before saved over it, asks whether to replace it: the tray in a box,
// the EFB app on its card, see keepOrAsk.

// askMode is how an import of the pilot's asks, see keepOrAsk.
type askMode int

const (
	// askTray asks in the tray's box, answered at any time: a box closed
	// otherwise, e.g. as the app quits, answers keep.
	askTray askMode = iota
	// askEFB asks on the EFB app's card, answered within
	// routeserver.AnswerWait: else the pilot's is kept.
	askEFB
)

// question is what an import asked, see keepOrAsk: whether to replace
// simbrief.FileName, which holds plan, of user, with SimBrief's plan. id
// tells it from another, which the answer names: random, as any MSFS
// package may answer as the EFB app does. older is whether it holds a
// route of before instead, see simbrief.Writer.OldRoute, and until when it
// may be answered last, zero for any time.
type question struct {
	id    string
	plan  *simbrief.Plan
	user  simbrief.User
	older bool
	until time.Time
}

// keeps is what of the pilot's stays unless q is answered replace, for the
// log.
func (q *question) keeps() string {
	if q.older {
		return "the older route"
	}

	return "the pilot's changes"
}

// keepOrAsk is what an import of plan, of u, which simbrief.FileName
// holds, changed by the pilot since, or older, with a route of before saved
// over it, tells: the question whether to replace it, asked as how says,
// which takeQuestion takes once answered. A question asked before gives
// way.
func (s *Import) keepOrAsk(
	plan *simbrief.Plan, u simbrief.User, older bool, how askMode,
) outcome {
	asked := &question{id: rand.Text(), plan: plan, user: u, older: older, until: time.Time{}}
	if how == askEFB {
		asked.until = s.clock().Add(routeserver.AnswerWait)
	}

	s.mu.Lock()
	s.question = asked
	s.mu.Unlock()

	if how == askEFB {
		// Left unanswered, e.g. as the EFB app closed: the log says so
		// once it may no longer be answered.
		time.AfterFunc(routeserver.AnswerWait, func() { s.expire(asked) })
	}

	holds := "it, changed since it was written, e.g. saved in SkyDemon"
	text, brief := fmt.Sprintf(askText, plan.Name(), simbrief.FileName), askBriefText

	if older {
		holds = "an older route, saved over it in SkyDemon"
		text, brief = fmt.Sprintf(askOlderText, simbrief.FileName, plan.Name()), askOlderBriefText
	}

	s.log.Printf("simbrief: plan %s %s not saved again yet: %s holds %s; the pilot is asked "+
		"whether to replace it", cmp.Or(plan.ID, "-"), plan.Name(), simbrief.FileName, holds)

	return outcome{text: text, brief: brief, isErr: false, ask: asked.id}
}

// expire forgets asked, the EFB app's question not answered within
// routeserver.AnswerWait, if still open, which the log says: the pilot's
// changes are kept.
func (s *Import) expire(asked *question) {
	s.mu.Lock()
	open := s.question == asked

	if open {
		s.question = nil
	}
	s.mu.Unlock()

	if open {
		s.logNotAnswered(asked)
	}
}

// logNotAnswered logs that asked wasn't answered in time, see expire.
func (s *Import) logNotAnswered(asked *question) {
	s.log.Printf("simbrief: plan %s %s not replaced: the question wasn't answered in time, so %s "+
		"keeps %s", cmp.Or(asked.plan.ID, "-"), asked.plan.Name(), simbrief.FileName, asked.keeps())
}

// dropQuestion is the question of id, see keepOrAsk, no longer open
// now, nil for none open, logging nothing: for one not answered, see
// answerTray, and takeQuestion's.
func (s *Import) dropQuestion(id string) *question {
	s.mu.Lock()
	defer s.mu.Unlock()

	asked := s.question
	if asked == nil || asked.id != id {
		return nil
	}

	s.question = nil

	return asked
}

// takeQuestion is the question of id, see keepOrAsk, answered now, nil,
// logged, for none open: answered already, asked anew or another plan
// saved since, or, past its until, not answered in time, which keeps the
// pilot's.
func (s *Import) takeQuestion(id string) *question {
	asked := s.dropQuestion(id)

	switch {
	case asked == nil:
		s.log.Printf("simbrief: an answer to a question no longer open: nothing replaced")

		return nil
	case !asked.until.IsZero() && s.clock().After(asked.until):
		s.logNotAnswered(asked)

		return nil
	}

	return asked
}

// answer answers the question of id, see keepOrAsk, within ctx: replace
// saves its plan as an import does, SimBrief's fuel and payload and all,
// the pilot's changes kept first as a copy, see keepChanges, so that the
// answer can be undone, also one another MSFS package gave, unless its
// user changed since; else simbrief.FileName keeps the pilot's changes.
// It returns what to tell, or why nothing was replaced:
// routeserver.ErrNoQuestion for a question no longer open, see
// takeQuestion. Replacing, it runs as the import that runs at a time,
// see take.
func (s *Import) answer(ctx context.Context, id string, replace bool) (outcome, error) {
	asked := s.takeQuestion(id)

	switch {
	case asked == nil:
		return outcome{}, routeserver.ErrNoQuestion
	case !replace:
		s.log.Printf("simbrief: plan %s %s not replaced, as the pilot answered: %s keeps %s",
			cmp.Or(asked.plan.ID, "-"), asked.plan.Name(), simbrief.FileName, asked.keeps())

		text := keptText
		if asked.older {
			text = keptOlderText
		}

		return outcome{
			text: fmt.Sprintf(text, simbrief.FileName, asked.plan.Name()),
			box:  "", brief: keptBriefText, warns: false, isErr: false, ask: "",
		}, nil
	}

	u, _, err := User(s.appDir)
	if err != nil || u.Key() != asked.user.Key() {
		s.log.Printf(
			"simbrief: plan %s %s not replaced: the SimBrief user changed since it was asked",
			cmp.Or(asked.plan.ID, "-"),
			asked.plan.Name(),
		)

		return outcome{}, routeserver.ErrNoQuestion
	}

	dir, text := s.routesDir()
	if text != "" {
		return outcome{}, importError(text)
	}

	out := s.save(ctx, dir, asked.plan)
	if out.isErr {
		return outcome{}, importError(out.text)
	}

	s.log.Printf(
		"simbrief: plan %s %s replaced %s, as the pilot answered",
		cmp.Or(asked.plan.ID, "-"),
		asked.plan.Name(),
		simbrief.FileName,
	)

	return out, nil
}

// answerTray answers the question of id the tray asked, see ForTray:
// replace in the background, telling tell what it did, as ForTray does;
// keep at once, which the box closing tells. Not answered, as the box
// was never shown or the app quits, it keeps the pilot's too; as does
// replace while another import runs, whose box can't be answered again:
// the question goes, and tell says to import again.
func (s *Import) answerTray(
	id string,
	replace, answered bool,
	tell func(out outcome),
) {
	switch {
	case !answered:
		if asked := s.dropQuestion(id); asked != nil {
			s.log.Printf("simbrief: plan %s %s not replaced: the question wasn't shown, or the "+
				"app quits, so %s keeps %s", cmp.Or(asked.plan.ID, "-"), asked.plan.Name(),
				simbrief.FileName, asked.keeps())
		}

		return
	case !replace:
		_, _ = s.answer(context.Background(), id, false)

		return
	}

	s.runInBackground(func(ctx context.Context) outcome {
		out, err := s.answer(ctx, id, true)

		switch {
		case errors.Is(err, routeserver.ErrNoQuestion):
			return failed(noQuestionText)
		case err != nil:
			return failed(err.Error())
		}

		return out
	}, func() outcome {
		if asked := s.dropQuestion(id); asked != nil {
			s.log.Printf("simbrief: plan %s %s not replaced: another import ran as the pilot "+
				"answered, so %s keeps %s", cmp.Or(asked.plan.ID, "-"), asked.plan.Name(),
				simbrief.FileName, asked.keeps())
		}

		return failed(answerBusyText)
	}, tell)
}
