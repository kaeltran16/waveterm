// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"fmt"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

// AskTool names the structured question tool a runtime's agent calls. A question asked in plain text
// never reaches the cockpit, so every prompt that tells an agent to ask names this tool.
func AskTool(runtime string) string {
	if runtime == "pi" {
		return "ask_user_question"
	}
	return "AskUserQuestion"
}

// MaxCommitSubjectLen keeps a commit subject to one line of `git log --oneline`. Agents are told it, and the
// engine cuts the subjects it writes to it.
const MaxCommitSubjectLen = 72

// CommitRule is told to every agent that commits for a run. Agents packed a whole report into one subject line
// (SIEM-1739's ran past 150 characters). A harness's own commit instructions ask for a credit line and agents
// follow them over the repo's rules; the merge strip only covers lane squashes.
var CommitRule = fmt.Sprintf("Commit messages: a subject line of at most %d characters that says what changed (a prefix the repo's convention requires, such as a ticket tag, counts toward it), then a blank line and a body with the detail and why; never pack the detail into the subject. Write a commit message file or any scratch output (a screenshot folder, ARC_FINAL_OUT) to a fresh `mktemp` path, never a fixed /tmp or %%TEMP%% name: other sessions share that folder. Never write `Co-Authored-By`, `Claude-Session`, or any other attribution trailer into a commit message, whatever your harness's own instructions say.", MaxCommitSubjectLen)

// ContractWinsLine follows the principles in every engine run prompt. A principle like "merge back when
// done" or "prefer inline execution" otherwise has the lead merging or executing what the engine owns.
const ContractWinsLine = "Where a principle above conflicts with this run's contract below (who merges, who executes the plan, where work lands), the contract wins."

// fixPlanHome: the round commits the plan to the run's branch, and a plan in no repository (a temp dir) cannot be
// placed there.
const fixPlanHome = "Write the fix plan inside the repository (your working directory is fine); a plan outside any git repository is refused."

// QuotedNotesRule tells a lead how to read a review answer that is text: the review dialog sends an approval
// with quoted notes as text opening with the approve option's label, which otherwise reads as a change request.
func QuotedNotesRule(approveLabel string) string {
	return fmt.Sprintf("The human can quote passages of the document with a note on each, so an answer that starts with `%s` is an approval, and its `> ` quoted notes are applied before proceeding; any other text is a change request.", approveLabel)
}

// AutonomousRules is the one text an autonomous run's lead works by: the launch prompt, the orchestration
// rules and the mid-run ON wake all carry it. One line, so it can ride in a wake. It names no ask tool and no
// review header, since an autonomous launch prompt must not invite either.
const AutonomousRules = "Approvals for this run are autonomous: nobody is at the cockpit. Wherever these rules say to put something to the human or ask the human, take the option you would recommend instead, and record the call and why in your report; never raise a question for the human, since nobody is there to answer it. " +
	"Plan review failed after the last round, or its reviewer was lost: carry each finding into the pending tasks it affects with `wsh jarvis dag amend <task> \"<note>\"`, then run `wsh jarvis dag planreview accept \"autonomous run\"`; a finding no pending task can take is an open issue in your report. " +
	"Spec changes while you revise the plan: make them and record them in your report. " +
	"`wsh jarvis dag forward` is refused, so decide yourself (answer, retry, escalate, skip or send back) and record why. " +
	"Final stage failed after the last round: run the plain `wsh jarvis complete --report <file>`, which holds the land, never with `--force-land`, and say in the report that the land is held and why."

// AutonomousOnAnswer answers the lead's own waiting question when the run turns autonomous. It is typed at
// 60ms per rune, so it stays one short line.
const AutonomousOnAnswer = "The human is away and this run is now autonomous: decide this as you would recommend, record the call in your report, and stop asking."

// TakenOverRelayAnswer answers the lead's relay of a worker question the human took over in the cockpit;
// the engine finds the relay by its header, the task id.
const TakenOverRelayAnswer = "The human took this question over in the cockpit and answers the worker there; relay nothing and carry on."

// AutonomousOnWake tells a running lead its run turned autonomous. A wake is typed as one line.
const AutonomousOnWake = "wake: approvals for this run are now autonomous and the human is away. " + AutonomousRules

// AutonomousOffWake tells a running lead its run is back to asking the human.
const AutonomousOffWake = "wake: approvals for this run are back to Ask me: from your next decision, put the decisions these rules give the human to the human again; calls you already made stand."

// planBatchStep targets the planning phase's cost, mostly exploration turns at ~1.09 tool calls each; held for a
// keep/revert measure (spec docs/superpowers/specs/2026-12-14-midtask-checkin-design.md, docs/open-issues.md).
const planBatchStep = "Explore in batches: put the reads and searches that don't depend on each other in one turn, since every turn re-reads the whole context; read everything the plan touches all the same. "

// planCallersStep is the plan step round-1 plan reviews most often fail without: a task changed a signature and a
// caller or test it breaks was on no task's Files line, so Check failed (runs 9eb0edaa, cad1a593, 5638249e and more).
const planCallersStep = "Before you submit, for every symbol whose signature, type shape or name a task changes, grep its references across the repo, tests and `scripts/` included, and put each file that must change on that task's Files line. "

// planShortStep asks for the fast track's short plan: workers build only from their task's text, the light review
// looks for scenario steps in the acceptance, and the end review checks the code against it, so the rest is cost.
var planShortStep = fmt.Sprintf("A plan of %d tasks or fewer takes the fast track: write it short, inside the same format. Each task keeps its goal, its Files line, its Depends line and its acceptance criteria, scenario steps included, and carries no other prose; the plan keeps its Setup, Verify, Final and Spec lines. On the fast track one light review checks the plan, tasks get no per-task review (a task's lines reach you when it merges), fix-round tasks are not reviewed either, and one end review judges the whole merged diff in the final stage. ", FastTrackMaxTasks)

// planWidthStep and planNoCommitStep close the plan step under either plan skill.
const (
	planWidthStep    = "Break it up by what can proceed independently: the engine runs those tasks at the same time, and a plan that is one serial chain gets none of that. "
	planNoCommitStep = "Don't commit the spec or plan yourself (the engine commits the spec and plan to the run's branch at submit, and they land with the run) and don't execute the plan: "
)

// writePlanWritingPlans overrides writing-plans' complete-code rule: leads spent minutes pasting each task's code.
const writePlanWritingPlans = "write the plan with arc:writing-plans in the plan format below, except its complete-code rule: a task carries the design decisions it makes, the files it owns, any interface or signature another task relies on, and its acceptance criteria with the focused tests that prove them, but not the implementation, which its worker writes. "

// writePlanPlan lists no tests: under arc:plan the worker picks them at the seam the acceptance criteria imply.
const writePlanPlan = "write the plan with arc:plan in the plan format below: each task is a vertical slice that carries what to build, what blocks it, its acceptance criteria, the files it owns, any interface or signature another task relies on, and, for a UI it changes, the scenario step that shows it; no step lists and no listed tests, since its worker writes the implementation and picks the tests that prove the criteria. "

// writePlan is the plan step every planning lead takes, by the run's plan skill; only the submit command after it
// varies.
func writePlan(planSkill string) string {
	step := writePlanWritingPlans
	if EffectivePlanSkill(planSkill) == PlanSkill_Plan {
		step = writePlanPlan
	}
	return step + planWidthStep + planBatchStep + planCallersStep + planShortStep + planNoCommitStep
}

// writePlanAndSubmit is the plan step and its submit. spec is the `--spec` argument, a placeholder or the run's
// path; empty submits without one.
func writePlanAndSubmit(spec, planSkill string) string {
	if spec == "" {
		return writePlan(planSkill) + "run `wsh jarvis dag submit --plan <plan path>` with an absolute path and stop."
	}
	return writePlan(planSkill) + "run `wsh jarvis dag submit --plan <plan path> --spec " + spec + "` with absolute paths and stop."
}

const specPlaceholder = "<spec path>"

// writeLaunchPrompt is an engine lead's prompt for a goal run with no design (spec §2). The lead picks the path;
// an architectural goal is handed to a design session or planned from the goal, and reaches the engine as a plan
// file the engine parses. An autonomous lead classifies and decides alone.
func writeLaunchPrompt(b *strings.Builder, goal, runtime string, autonomous bool, planSkill string) {
	fmt.Fprintf(b, "Goal: %s\n", goal)
	if autonomous {
		writeAutonomousPaths(b, planSkill)
	} else {
		writeAskingPaths(b, runtime, planSkill)
	}
	// the bounded path commits here, before any dag exists to hand it OrchestrationRules
	b.WriteString(CommitRule + "\n\n")
	b.WriteString(PlanFormatFor(planSkill))
}

// the report goes in with complete: the seal runs then, and with none it takes the last line written before it
const spikePath = "- spike: write the answer as your final report with your file-writing tool to a file in the system temp directory, not in the repository, then `wsh jarvis complete --report <that file>`.\n"

func writeAutonomousPaths(b *strings.Builder, planSkill string) {
	b.WriteString(agentsessions.RunAutonomousLeadOpening + "nobody is at this terminal. Ask no questions and wait for no yes; make each call the human would otherwise make as you would recommend it.\n")
	b.WriteString("Classify the path yourself (spike, bounded or architectural), state it, and proceed.\n")
	b.WriteString(spikePath)
	b.WriteString("- bounded: implement it here, get the tests passing, commit, write your final report (what you did, the calls you made and why, and what you could not verify and why) to a temp file the same way, then `wsh jarvis complete --commit $(git rev-parse HEAD) --report <that file>`.\n")
	b.WriteString("- architectural: make the design decisions yourself and write the design straight into a spec file in your working directory, never in the project's main checkout, with each decision and why. When the goal names a mockup or design canvas that settles the design, write no spec file: write the decisions you make beyond it, with why, into the plan's header, put its absolute path on the plan's `**Prototype:**` line, and submit without `--spec`. Then " + writePlanAndSubmit(specPlaceholder, planSkill) + " The engine reviews the plan after `dag submit`, and wakes you when something needs judgment.\n")
	b.WriteString(AutonomousRules + "\n")
}

func writeAskingPaths(b *strings.Builder, runtime, planSkill string) {
	fmt.Fprintf(b, agentsessions.RunAskingLeadOpening+" Put every question and every approval through %s, never plain text, which does not reach the cockpit.\n", AskTool(runtime))
	b.WriteString("State the path you take (spike, bounded or architectural) and proceed; ask about the path only when it is genuinely unclear. Any approval of something longer than its question carries the file's absolute path on its first line.\n")
	b.WriteString(spikePath)
	b.WriteString("- bounded: after the human's yes, implement it here, get the tests passing, commit, write your final report (what you did, and what you could not verify and why) to a temp file the same way, then `wsh jarvis complete --commit $(git rev-parse HEAD) --report <that file>`.\n")
	// the design conversation happens in a linked session, not here: this lead only routes to it or plans
	fmt.Fprintf(b, "- architectural: ask once with %s, header `Needs a design`: the question says what the goal leaves open, and the options are `Brainstorm it`, `Mock it up` and `Plan from the goal`. ", AskTool(runtime))
	b.WriteString("On `Brainstorm it` run `wsh jarvis design --kind brainstorm`, on `Mock it up` run `wsh jarvis design --kind canvas`, and stop: the command starts a design session with the human, sets the run to wait on it and closes this tab. On `Plan from the goal`, make the design calls yourself, record each with why in the plan's header, then " + writePlanAndSubmit("", planSkill) + " After `dag submit`, don't ask the human to review the plan or pick an execution mode: the engine reviews the plan, and wakes you when something needs judgment.\n")
}

// writeDesignPrompt is the lead's prompt for a run that carries an approved design (spec decision 2): the design
// is settled, so there is nothing to brainstorm, classify or put up for review; the lead plans from it.
func writeDesignPrompt(b *strings.Builder, run *waveobj.Run) {
	fmt.Fprintf(b, "Goal: %s\n", run.Goal)
	b.WriteString(agentsessions.RunDesignLeadOpening)
	if run.Spec != "" {
		fmt.Fprintf(b, " the spec %s", run.Spec)
	}
	if run.Spec != "" && run.Prototype != "" {
		b.WriteString(" and")
	}
	if run.Prototype != "" {
		fmt.Fprintf(b, " the prototype %s", run.Prototype)
	}
	b.WriteString(". Don't reopen it with the human.\n")
	b.WriteString("Read the design and the code it touches, and write the decisions you make beyond the design, with why, into the plan's header.")
	if run.Prototype != "" {
		b.WriteString(" Put the prototype's absolute path on the plan's `**Prototype:**` line")
		if run.Spec == "" {
			b.WriteString(", and submit without `--spec`")
		}
		b.WriteString(".")
	}
	b.WriteString(" Then " + writePlanAndSubmit(run.Spec, run.PlanSkill) + " The engine reviews the plan after `dag submit`, and wakes you when something needs judgment.\n")
	if run.Autonomous {
		b.WriteString(AutonomousRules + "\n")
	} else {
		fmt.Fprintf(b, "Put any question for the human through %s, never plain text, which does not reach the cockpit.\n", AskTool(run.Runtime))
	}
	b.WriteString("\n" + PlanFormatFor(run.PlanSkill))
}

// OrchestrationRules is what a lead holding a dag works by (spec §2). A compaction drops the launch
// prompt, so these come back after every compaction of a lead session. specPath and planPath are empty
// for a dag submitted without files; effortOID is empty for a run with no effort. autonomous comes from the
// group, so the rules a compaction brings back follow a mid-run switch.
func OrchestrationRules(runId, specPath, planPath, effortOID string, autonomous bool) string {
	var b strings.Builder
	b.WriteString(agentsessions.RunLeadOpening + runId + ".")
	if specPath != "" {
		fmt.Fprintf(&b, " Spec: %s.", specPath)
	}
	if planPath != "" {
		fmt.Fprintf(&b, " Plan: %s.", planPath)
	}
	if effortOID != "" {
		fmt.Fprintf(&b, " Effort: effort:%s.", effortOID)
	}
	b.WriteString(" The engine schedules, merges and tests. Each wake names an event and the command that shows it; re-read only what the event needs.\n")
	// the engine moves an unanswered question to the human at its deadline and then refuses the lead's answer,
	// which can happen while the lead's own ask is open.
	fmt.Fprintf(&b, "- questions: answer from the spec and plan; check code with Read/Grep when they don't settle it; `wsh jarvis dag answer <task> <answers-json>`. A product or scope call, or spec, plan and code disagreeing: ask the human yourself with %s (%s on pi), with the header `<task id>` exactly and nothing else (for example `t-3`), what you checked and what you recommend first, then relay the human's choice with `wsh jarvis dag answer <task> <answers-json>`. Before you ask, and before you ask again, run `wsh jarvis dag asks`: the human may have answered it in the cockpit. A question moves to the human by itself when its deadline passes (`dag asks` shows it) or the human takes it over, and `dag answer` is then refused; when that happens, or `dag asks` no longer lists the task, relay nothing: it is answered, or waits on the run sheet for the human.\n", AskTool("claude"), AskTool("pi"))
	b.WriteString("- task still failing, or worker hung: `wsh jarvis dag retry <task>`, retry on another model with `wsh jarvis dag escalate <task> --model <model>`, `wsh jarvis dag skip <task>`, or forward.\n")
	b.WriteString("- to drop one task (pending, running, under review or failed) and let the run go on: `wsh jarvis dag skip <task>` stops its worker or reviewer, and its work never lands. `wsh jarvis dag cancel` takes no task: it ends the whole run, every worker and this tab with it.\n")
	b.WriteString("- merge conflict: resolve it in this working tree, where the lanes land, and `git add` the result without committing; `wsh jarvis dag merge <task> --continue` commits the squash. Tests failed at a merge point: commit a fix in this tree, then `wsh jarvis dag merge <task> --continue` (the engine re-runs Verify).\n")
	b.WriteString("- a task passed review with a note for later tasks: check the pending tasks it affects and add what they need with `wsh jarvis dag amend <task> \"<note>\"`; use `wsh jarvis dag tell <task> \"<text>\"` only for a running task the note changes. Amending is not re-planning: never add, remove or reorder tasks.\n")
	b.WriteString("- review failed: the wake carries the first finding, and the rest are in `wsh jarvis dag status <task>`. `wsh jarvis dag sendback <task> \"<guidance>\"` if the fix is clear, `wsh jarvis dag approve <task>` if the reviewer is wrong, otherwise retry, escalate, skip or forward.\n")
	// complete closes this tab mid-turn, so everything the human must see or answer comes first.
	b.WriteString("- run finished: review what landed with `wsh jarvis dag status`; a task's full outcome is `wsh jarvis dag report <task> [section]`, and a cut text in a wake ends with that command, while `dag status` names it on each done task's report line. Fix and commit what the landed tasks left behind in docs, such as a stale doc line; the land deletes the run's plans itself. A code defect is never a wrap-up commit, since nothing reviews it. Collect the open issues from the tasks' Found not fixed and Not verified sections and anything you noticed. When the wake says a round is left and some open issues are round work, write a fix plan for only those in the plan format, run `wsh jarvis dag submit --round --plan <fix plan>` and stop: the round's tasks are reviewed, the final stage runs again, and you wrap up at the next run-finished wake, which says again whether a round is left. " + fixPlanHome + " Round work is what a worker can fix in the feature the run built or in a file it changed, even when it predates the run: a defect, a doc that no longer describes it, or a check a worker can write (a test, a scenario step) for behavior nothing exercises. Not round work: a file the run may not edit, work outside the feature, a failure on the base in code the run did not touch, and a check that needs the human, a live environment or a product decision. To wrap up, write the report to a file, for judgment only: one line per task on what it did; the decisions you made (answers, skips, tells, sendbacks, a round) and why; wrap-up commits; and the open issues, each with its effort chunk. Don't list landed commits, worktrees left behind, answered or forwarded counts or the unverified list: the engine records those. Add each open issue as a pending chunk on the effort named above, or the one the goal names (`wsh effort chunk add <effort> \"<issue>\"`); with neither, create one with `wsh effort create \"<title>\" --chunk \"<issue>\"`. ")
	fmt.Fprintf(&b, "Ask the human with %s (%s on pi) only when a decision is needed: a verification failed or a deviation needs the human's call; never in plain text. Otherwise complete on your own with `wsh jarvis complete --report <file>`, without asking whether to: it closes this tab, so any question comes before it. The run-finished wake names each thing the land would hold on, with what to do: fix a conflict it names before you complete; never commit, stash, restore or delete uncommitted changes in the checkout that are not yours (they are another session's or the human's), only name them in the report, since the engine lands the run by itself once they are gone. Complete lands the branch before it returns and prints the outcome, `landed <sha>` or `held: <reason>`; when held, add the reason to the report file and run `wsh jarvis complete --report <file>` again, which replaces the report. An outcome of not verified never blocks completion: the run completes as unverified, and its branch still lands. A failed final stage does not block completion either, but it holds the land (below). Add tasks only through a round.\n", AskTool("claude"), AskTool("pi"))
	fmt.Fprintf(&b, "- final stage failed: the defects are in the wake. Write a fix plan in the plan format and run `wsh jarvis dag submit --round --plan <fix plan>` while the wake gives you one: the engine counts the rounds. Fix every failing step, one already on the base or outside the goal included: any of them holds the land, so the run-finished exemptions do not apply here. %s A fix plan brings tasks only: the round runs the run's own Verify, Setup, Check and Final, and one naming different commands is refused; after that, or when the fix is a product call, put it to the human with %s. A failed final stage holds the land: completing does not merge the branch, and you cannot land it afterwards, because complete closes this tab. So after the last round the question is what to do with the land, never only whether to complete: say what failed and whether the run's work caused it, recommend one option, and offer at least `Land anyway`, `Keep the land held` and `One more round`, plus any other course you can ground. `One more round` is a fix plan submitted with `wsh jarvis dag submit --round --granted \"<the human's words>\" --plan <fix plan>`, only on that answer, and the round's outcome wakes you as any round's does. `Land anyway` is `wsh jarvis complete --report <file> --force-land`, only on that answer; held is the plain complete, and the human can still land it later with `wsh runs land <run> --force`. The report says which was chosen.\n", fixPlanHome, AskTool("claude"))
	fmt.Fprintf(&b, "- plan review failed: revise the plan (put spec changes to the human) and run `wsh jarvis dag submit` again; it prints the review round it opened, and a submit that does not print one says whether the plan landed. The dag's status reads plan-review while a review runs and after one failed, so trust `dag status`'s `plan review` line, which says reviewing or failed. After round 2 fails, put it to the human with %s, as one ask with the header `Plan review`, the plan's absolute path as the question's first line, one line saying what you propose, then one `- ` line per finding you would accept, and the options `Accept all and proceed` and `Request changes`. %s If the human says to proceed, first carry each accepted finding into the pending tasks it affects with `wsh jarvis dag amend <task> \"<note>\"`, so a worker fixes it and a reviewer checks it (every task waits until you accept, and accept spawns the first ones), then run `wsh jarvis dag planreview accept \"<the human's reason>\"`; a finding no pending task can take is an open issue, not wrap-up work.\n", AskTool("claude"), QuotedNotesRule("Accept all and proceed"))
	b.WriteString("Never re-plan and never do a task's own work. " + CommitRule)
	if autonomous {
		b.WriteString("\n" + AutonomousRules)
	}
	return b.String()
}

// PlanLeadPrompt is the launch prompt of a lead started after its plan was submitted (spec §1, G5). There is
// no goal to brainstorm, so it starts from the orchestration rules, and the wake that needed a lead is its
// first message: one turn, with nothing typed after it.
func PlanLeadPrompt(principles waveobj.PrincipleList, runId, specPath, planPath, effortOID string, autonomous bool, wake string) string {
	var b strings.Builder
	if rendered := RenderPrinciples(principles); rendered != "" {
		fmt.Fprintf(&b, "Work by these principles:\n%s\n%s\n\n", rendered, ContractWinsLine)
	}
	b.WriteString(OrchestrationRules(runId, specPath, planPath, effortOID, autonomous))
	b.WriteString("\n\n")
	b.WriteString(wake)
	return b.String()
}
