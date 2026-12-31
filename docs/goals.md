# Goals
Aim: University students can study a whole module from their own notes, deadlines and practice questions in one place, and trust that nothing they put in gets lost.

Semyon confirmed the numbered goals and their targets on 2026-12-30. The aim, the non-goals and any subsystem target not marked confirmed are still proposals. Agents only update `Now`. Run the commands from the repo root after `git fetch`.

## G1. A student who has never seen OghmaNotes reaches a useful study action without help
Metric: first-time students who get from sign-up to a cited answer or a finished quiz round unaided
Measure: manual: Semyon runs the session kit in `docs/research/2026-11-13-first-user-sessions.md` and records each student, once per round of five
Now: 0 of 5, no sessions are recorded and #402 is open (2026-12-30)
Target: 4 of 5 by 2027-03-31
Guardrail: nobody in a session loses work or sees another person's data

## G2. New students can be invited without a known safety gap
Metric: unticked hard beta blockers in the launch checklist
Measure: `git show origin/dev:docs/product/launch-checklist.md | sed -n '/^## 1\./,/^## 2\./p' | grep -c '^- \[ \]'`
Now: 7 (2026-12-30)
Target: 0 by 2027-01-25
Guardrail: a box is ticked only with a link to the evidence

## G3. Students never lose work they put in
Metric: confirmed ways that an edit, import or review history was lost or damaged, counted by month found
Measure: manual: Semyon counts them from merged fixes and user reports, monthly
Now: 3 in December, all fixed (#920, #921, #924) (2026-12-28)
Target: 0 in February, checked on 2027-03-01
Guardrail: losses are still looked for and reported, so the count does not fall through silence

## G4. Quiz questions are worth answering
Metric: questions out of 20 that Semyon would accept as fair exam practice
Measure: manual: Semyon judges 20 fresh questions across two modules, monthly
Now: not measured (2026-12-28)
Target: 17 of 20 by 2027-02-28
Guardrail: a round still starts straight away from existing cards

## G5. A merged fix reaches students within two days
Metric: hours from a commit landing on `dev` to its release into `main`, median and p90 over 30 days
Measure: `git log origin/main --first-parent --merges --since='30 days ago' --format='%H %ct' | while read m t; do git log --no-merges --format=%ct "$m^2" "^$m^1" | awk -v t="$t" '{printf "%.1f\n",(t-$1)/3600}'; done | sort -n | awk '{a[NR]=$1} END{print "n="NR, "median="a[int((NR+1)/2)]"h", "p90="a[int(NR*.9)]"h"}'`
Now: median 4.7 h, p90 81.1 h, 139 commits (2026-12-30)
Target: p90 under 48 h by 2027-02-28
Guardrail: every release pull request passes the full checks before it merges

## Subsystems

### Notes, editor and vault
Serves: G3
Metric: G3's confirmed losses that trace back to saving, importing or exporting
Measure: manual: classify each G3 loss when it is found
Now: 3 in December (2026-12-28)
Target: 0 in February, checked on 2027-03-01

### Chat, search and extraction
Serves: G1, G2
Metric: the production PDF check still open as #304
Measure: `gh issue view 304 --repo semyonfox/oghma --json state --jq .state`
Now: OPEN (2026-12-30)
Target: CLOSED with evidence by 2027-01-25

### Quiz
Serves: G4
Metric: G4's rejected questions, grouped by cause
Measure: manual: note the cause while judging the 20 questions
Now: not measured (2026-12-28)
Target: no cause appears more than once by 2027-02-28

### Calendar, coursework and Canvas sync
Serves: G1, G3
Metric: deadlines in Canvas that are missing or wrong in OghmaNotes
Measure: manual: Semyon compares one week in both, fortnightly in term
Now: not measured (2026-12-28)
Target: 0 in two checks in a row by 2027-02-28

### Study map
Serves: G1
Metric: students in the G1 sessions who find a named topic's material without help
Measure: manual: add one map task to the session kit
Now: not measured (2026-12-28)
Target: 4 of 5 by 2027-03-31 (confirmed 2026-12-30)

### Android app
Serves: G1
Metric: main flows checked on a physical phone for the current release
Measure: manual: Semyon runs sign-in, edit, PDF, quiz and reminder once per release
Now: not measured, recent PRs used emulators and browsers (2026-12-28)
Target: 5 of 5 on the next release

### CI and deploys
Serves: G5
Metric: median minutes for a passing `Test` run on a pull request
Measure: `gh run list --repo semyonfox/oghma --workflow Test --event pull_request --status success --limit 40 --json startedAt,updatedAt --jq '[.[]|((.updatedAt|fromdate)-(.startedAt|fromdate))/60]|sort|.[length/2|floor]*10|round/10'`
Now: 1.7 (2026-12-30)
Target: stay under 5 by 2027-02-28

### Public site and pricing
Parked on 2026-12-30. Fixes only until the G1 sessions have run.

## Non-goals

- Being a general note-taking app. The case for the product is studying a real module.
- Replacing a student's task manager. Tasks here exist to plan study time.
- Copying lecturers' Canvas material at scale before there is an agreement with them.
- Growth, paid plans or a wider launch before the G1 sessions have run.
- Tracking individual students to improve the numbers above.
