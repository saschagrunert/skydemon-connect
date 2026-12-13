package simbriefimport

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// An import of the pilot's, of the plan simbrief.FileName holds already
// but changed in SkyDemon since, e.g. its fuel or payload, asks whether
// to replace it: the tray in a box, the EFB app on its card, see
// keepOrAsk. The watch never asks: it keeps the pilot's, see autoSave.

// askMode is how an import of the pilot's asks, see keepOrAsk.
type askMode int

const (
	// keepEdited asks nothing, and keeps the pilot's changes, telling so:
	// Check SimBrief now while the watch is off, whose balloon can't ask.
	keepEdited askMode = iota
	// askTray asks in the tray's box, answered at any time: a box closed
	// otherwise, e.g. as the app quits, answers keep.
	askTray
	// askEFB asks on the EFB app's card, answered within
	// routeserver.AnswerWait: else the pilot's is kept.
	askEFB
)

// question is what an import asked, see keepOrAsk: whether to replace
// simbrief.FileName, which holds plan, of user, with SimBrief's plan. id
// tells it from another, which the answer names: random, as any MSFS
// package may answer as the EFB app does. until is when it may be
// answered last, zero for any time.
type question struct {
	id    string
	plan  *simbrief.Plan
	user  simbrief.User
	until time.Time
}

// keepOrAsk is what an import of plan, of u, which simbrief.FileName
// holds, changed by the pilot since, tells, as how says: that it is kept,
// see keep, or the question whether to replace it, which takeQuestion
// takes once answered. A question asked before gives way.
func (s *Import) keepOrAsk(plan *simbrief.Plan, u simbrief.User, how askMode) outcome {
	if how == keepEdited {
		return outcome{text: s.keep(plan), isErr: false, ask: ""}
	}

	asked := &question{id: rand.Text(), plan: plan, user: u, until: time.Time{}}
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

	s.log.Printf("simbrief: plan %s %s not saved again yet: %s holds it, changed since it was "+
		"written, e.g. saved in SkyDemon; the pilot is asked whether to replace it",
		orDash(plan.ID), plan.Name(), simbrief.FileName)

	return outcome{
		text: fmt.Sprintf(askText, plan.Name(), simbrief.FileName), isErr: false, ask: asked.id,
	}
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
		"keeps the pilot's changes", orDash(asked.plan.ID), asked.plan.Name(), simbrief.FileName)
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
// logged, for none open: answered already, asked anew since, or, past
// its until, not answered in time, which keeps the pilot's.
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
// user changed or a newer plan was seen since; else simbrief.FileName
// keeps the pilot's changes. It returns what to tell,
// or why nothing was replaced: routeserver.ErrNoQuestion for a question
// no longer open, see takeQuestion. Replacing, it runs as the import that
// runs at a time, see take.
func (s *Import) answer(ctx context.Context, id string, replace bool) (string, error) {
	asked := s.takeQuestion(id)

	switch {
	case asked == nil:
		return "", routeserver.ErrNoQuestion
	case !replace:
		s.log.Printf("simbrief: plan %s %s not replaced, as the pilot answered: %s keeps their "+
			"changes", orDash(asked.plan.ID), asked.plan.Name(), simbrief.FileName)

		return fmt.Sprintf(keptNoticeText, simbrief.FileName, asked.plan.Name()), nil
	}

	u, _, err := User(s.appDir)
	if err != nil || u.Key() != asked.user.Key() {
		s.log.Printf(
			"simbrief: plan %s %s not replaced: the SimBrief user changed since it was asked",
			orDash(asked.plan.ID),
			asked.plan.Name(),
		)

		return "", routeserver.ErrNoQuestion
	}

	if s.lastSeenOf(u) != seenOf(asked.plan, u) {
		s.log.Printf("simbrief: plan %s %s not replaced: another plan was seen since it was asked",
			orDash(asked.plan.ID), asked.plan.Name())

		return "", routeserver.ErrNoQuestion
	}

	dir, text := s.routesDir()
	if text != "" {
		return "", importError(text)
	}

	kept, err := s.keepChanges(dir)
	if err != nil {
		return "", importError(s.keptFailedText(err, dir))
	}

	done, isErr := s.save(ctx, dir, asked.plan)
	if isErr {
		return "", importError(done.text)
	}

	s.seenNow(asked.plan, u)
	s.log.Printf("simbrief: plan %s %s replaced %s, as the pilot answered", orDash(asked.plan.ID),
		asked.plan.Name(), simbrief.FileName)

	if kept != "" {
		done.text += fmt.Sprintf(keptCopyText, kept)
	}

	return done.text, nil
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
	tell func(text string, isErr bool),
) {
	switch {
	case !answered:
		if asked := s.dropQuestion(id); asked != nil {
			s.log.Printf("simbrief: plan %s %s not replaced: the question wasn't shown, or the "+
				"app quits, so %s keeps the pilot's changes", orDash(asked.plan.ID),
				asked.plan.Name(), simbrief.FileName)
		}

		return
	case !replace:
		_, _ = s.answer(context.Background(), id, false)

		return
	}

	s.runInBackground(func(ctx context.Context) outcome {
		text, err := s.answer(ctx, id, true)

		switch {
		case errors.Is(err, routeserver.ErrNoQuestion):
			return failed(noQuestionText)
		case err != nil:
			return failed(err.Error())
		}

		return outcome{text: text, isErr: false, ask: ""}
	}, func() outcome {
		if asked := s.dropQuestion(id); asked != nil {
			s.log.Printf("simbrief: plan %s %s not replaced: another import ran as the pilot "+
				"answered, so %s keeps the pilot's changes", orDash(asked.plan.ID),
				asked.plan.Name(), simbrief.FileName)
		}

		return failed(answerBusyText)
	}, func(out outcome) { tell(out.text, out.isErr) })
}
