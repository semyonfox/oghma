# Principles

Ranked. The higher rank wins on conflict. Semyon confirmed every entry one by one on 2026-12-29. The ranking is proposed.
Evidence is references only, because the decision eval feeds this file to the model and a described outcome would leak answers.

## P1. Keep anything a student wrote, imported or reviewed, even when keeping it is awkward
Status: confirmed
Rejects: deleting, rewriting or retrying over student data to reach a clean or simple state
Because: people revise from these notes daily, and a lost edit or review history cannot be rebuilt
Trades away: untidy rows, extra recovery states and some failures that need a manual restart
Evidence: #283, #505, #506, #745, #920, #921, #932, #1022, a5ad05e0
Enforced by: judgement (tests cover the known cases, nothing covers a new feature)

## P2. Keep Canvas content import behind its switch, and leave who gets it to Semyon
Status: confirmed
Rejects: turning it on by default, removing it from a deployment that uses it, or adding a new route around the switch
Because: how it should work for a wider launch still needs discussion with universities and Canvas
Trades away: a new deployment starts without course material until someone turns it on
Evidence: #716, e00eacf1, 09228d3f, docs/engineering/canvas-data-emergency-plan.md, Semyon 2026-12-29
Enforced by: `CANVAS_CONTENT_IMPORT` for Canvas, judgement for any new source

## P3. When a change matters, AI and shortcuts prepare it and the student makes it
Status: confirmed
Rejects: acting straight away on coursework, calendars, files or deletions, and asking for a press on small changes that can be undone
Because: a surprise in graded coursework, calendars or files costs trust or marks, while needless presses slow studying down
Trades away: one more press on the actions that matter, including the ones that were right
Evidence: #944, #947, #974, #985, #995, Semyon 2026-12-29
Enforced by: judgement

## P4. Show a failure or a gap plainly, and do not cover it with a fallback
Status: confirmed
Rejects: quietly switching provider, skipping content or continuing with a weaker answer
Because: hidden failures ran for days here, and a student cannot tell a weak answer from a good one
Trades away: some requests fail that a fallback would have served
Evidence: #154, #855, #924, #935, #1000, #1022
Enforced by: judgement

## P5. Follow GDPR, keep analytics about people opt-in and anonymised, and never log anything that identifies a student
Status: confirmed
Rejects: storing session identifiers, note text, marks or user ids because they would be useful later
Because: the app holds private notes, marks and feedback, and logs travel further than the database does
Trades away: slower investigations and rougher product numbers
Applies to: basic error and security logs run without opt-in, with identifying details stripped
Evidence: #360, #583, #609, #667, #855, Semyon 2026-12-29
Enforced by: log scrubber and the ESLint rule on logger messages, judgement for new analytics

## P6. If the AI is not sure enough, drop its output and do not ask the student to check it
Status: confirmed
Rejects: a review queue, or showing uncertain output with a warning
Because: checking machine output is a chore that takes the place of studying
Trades away: some correct output is lost
Evidence: #682, #727, #741, 28c40f5e
Enforced by: `TAG_CONFIDENCE` for study map tags, judgement elsewhere

## P7. Organise by signals that real courses reliably have, and let the student's own choice win
Status: confirmed
Rejects: a neat structure built on week numbers, Canvas status or text patterns that are often missing or wrong
Because: Galway courses leave those fields unset or years out of date, so the structure fills with junk
Trades away: tidier default views for the few courses that are set up well
Evidence: #315, #630, #690, #755
Enforced by: `app.course_archived` for archived courses, judgement elsewhere

## P8. Give the screen and the clicks to the study material, and keep controls quiet
Status: confirmed
Rejects: labels, toolbars, confirm steps and options that explain or configure the interface
Because: this is a focused study space, and busy screens are the complaint that keeps coming back
Trades away: some discoverability for newcomers
Evidence: #551, #616, #681, #741, #919, #953, #962
Enforced by: judgement

## P9. Have one way to do each job, and extend the one that already works
Status: confirmed
Rejects: a second screen, provider, sync route or check that does nearly the same thing
Because: one person maintains this, and each duplicate has drifted or broken separately
Trades away: native feel, redundancy and features only the second route could offer
Evidence: #477, #524, #755, #922, #935, #956, #1015
Enforced by: judgement

## P10. Until there is revenue or a public launch, pay nothing while idle and accept slower starts or short gaps
Status: confirmed
Rejects: warm capacity, overlapping deploys or the strongest model setting by default
Because: there is no revenue yet, and everything else runs on one home server
Trades away: cold starts, short deploy gaps and some answer quality
Evidence: #272, #377, #602, #631, 8808ce2b, b9c9a109, Semyon 2026-12-29
Enforced by: judgement

## Candidates

Never applied. Each needs a decision from Semyon.

- Merge into `dev` quickly and keep the full checks for the release into `main`. Evidence: #719, #721. Well supported, but it is a delivery rule and the list is already at ten.
- Leave the learning method open, and do not build one person's way of studying into the app. Evidence: one session on 2026-11-03, no PR.
