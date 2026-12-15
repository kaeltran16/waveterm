// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func mustParsePlan(t *testing.T, src string) Plan {
	t.Helper()
	p, err := ParsePlan(src)
	if err != nil {
		t.Fatalf("ParsePlan: %v", err)
	}
	return p
}

// depLists renders each task as "id:dep,dep" so nil and empty deps compare equal.
func depLists(tasks []waveobj.TaskNode) []string {
	out := make([]string, len(tasks))
	for i, t := range tasks {
		out[i] = t.ID + ":" + strings.Join(t.Deps, ",")
	}
	return out
}

func TestParsePlanDependencies(t *testing.T) {
	t.Run("a task with no Depends line follows the previous task", func(t *testing.T) {
		p := mustParsePlan(t, "### Task 1: a\ndo a\n\n### Task 2: b\ndo b\n")
		want := []string{"t-1:", "t-2:t-1"}
		if got := depLists(p.Tasks); !reflect.DeepEqual(got, want) {
			t.Fatalf("got %v, want %v", got, want)
		}
		if p.Verify != "" || p.Setup != "" {
			t.Fatalf("Verify and Setup are optional, got %q / %q", p.Verify, p.Setup)
		}
	})
	t.Run("none and lists", func(t *testing.T) {
		p := mustParsePlan(t, "### Task 1: a\n### Task 2: b\n**Depends on:** none\n### Task 3: c\n\n**Depends on:** Task 1, Task 2\n")
		want := []string{"t-1:", "t-2:", "t-3:t-1,t-2"}
		if got := depLists(p.Tasks); !reflect.DeepEqual(got, want) {
			t.Fatalf("got %v, want %v", got, want)
		}
	})
	// an explicit Depends line naming the task before is not the default edge, though the two read the same
	t.Run("implicit edges are the tasks with no Depends line", func(t *testing.T) {
		p := mustParsePlan(t, "### Task 1: a\n### Task 2: b\n### Task 3: c\n**Depends on:** Task 2\n### Task 4: d\n**Depends on:** none\n### Task 5: e\n")
		if want := []string{"t-2", "t-5"}; !reflect.DeepEqual(p.ImplicitDeps, want) {
			t.Fatalf("ImplicitDeps = %v, want %v", p.ImplicitDeps, want)
		}
	})
}

func TestParsePlanRejects(t *testing.T) {
	cases := []struct {
		name    string
		src     string
		errPart string
	}{
		{"no tasks", "# Plan\n\nJust prose.\n", "no tasks"},
		{"forward reference", "### Task 1: a\n**Depends on:** Task 2\n### Task 2: b\n", "Task 2"},
		{"unknown reference", "### Task 1: a\n### Task 2: b\n**Depends on:** Task 0\n", "Task 0"},
		{"malformed reference", "### Task 1: a\n### Task 2: b\n**Depends on:** the first one\n", "the first one"},
		{"duplicate reference", "### Task 1: a\n### Task 2: b\n### Task 3: c\n**Depends on:** Task 1, Task 1\n", "Task 1"},
		{"empty Depends", "### Task 1: a\n### Task 2: b\n**Depends on:**\n", "Depends on"},
		{"out-of-order number", "### Task 1: a\n### Task 3: c\n", "Task 3"},
		{"Verify without backticks", "**Verify:** task test\n\n### Task 1: a\n", "Verify"},
		{"a second Verify line", "**Verify:** `a`\n**Verify:** `b`\n\n### Task 1: a\n", "Verify"},
		{"Check without backticks", "**Check:** task check:ts\n\n### Task 1: a\n", "Check"},
		{"a second Check line", "**Check:** `a`\n**Check:** `b`\n\n### Task 1: a\n", "Check"},
		// audit c2-R1: a plan-level line after a task rode in its text and the engine never ran it
		{"Verify in a closing section", "### Task 1: a\ndo a\n### Task 2: b\ndo b\n\n## Verification\n**Verify:** `go test ./...`\n", "before the first task"},
		{"Setup under a task heading", "### Task 1: a\n**Setup:** `task worktree:prepare`\n", "before the first task"},
		{"Check after a task", "### Task 1: a\ndo a\n**Check:** `task check:ts`\n", "before the first task"},
		{"Final after a task", "### Task 1: a\ndo a\n**Final:** `node x.mjs`\n", "before the first task"},
		{"Effort after a chunked task", "### Task 1: a\n**Chunk:** c\ndo a\n**Effort:** e1\n", "before the first task"},
		{"Prototype after a task", "### Task 1: a\ndo a\n**Prototype:** x.html\n", "before the first task"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := ParsePlan(c.src)
			if err == nil {
				t.Fatal("want an error")
			}
			if !strings.Contains(err.Error(), c.errPart) {
				t.Fatalf("error %q should name %q", err, c.errPart)
			}
		})
	}
}

func TestParsePlanCheck(t *testing.T) {
	src := "**Verify:** `task test`\n**Check:** `task check:ts`\n\n### Task 1: a\n"
	p := mustParsePlan(t, src)
	if p.Verify != "task test" || p.Check != "task check:ts" {
		t.Fatalf("got verify %q, check %q", p.Verify, p.Check)
	}
}

func TestParsePlanPreamble(t *testing.T) {
	src := "# Coupon codes\n\n**Verify:** `task test`\n\nNever edit docs/.\n\n```\nfenced example\n```\n\nSecond paragraph.\n\n\n### Task 1: a\ndo a\n"
	p := mustParsePlan(t, src)
	for _, want := range []string{"Never edit docs/.", "```\nfenced example\n```", "Second paragraph."} {
		if !strings.Contains(p.Preamble, want) {
			t.Fatalf("preamble missing %q, got %q", want, p.Preamble)
		}
	}
	for _, gone := range []string{"# Coupon codes", "Coupon codes\n", "**Verify:**", "task test"} {
		if strings.Contains(p.Preamble, gone) {
			t.Fatalf("preamble must not carry the title or command lines, found %q in %q", gone, p.Preamble)
		}
	}
	if strings.HasPrefix(p.Preamble, "\n") || strings.HasSuffix(p.Preamble, "\n") {
		t.Fatalf("leading/trailing blank lines must be trimmed, got %q", p.Preamble)
	}
}

func TestParsePlanSpec(t *testing.T) {
	cases := map[string]string{
		"**Spec:** `docs/specs/coupons.md`":                                        "docs/specs/coupons.md",
		"**Spec:** `docs/specs/coupons.md` — read it in full before your task.":    "docs/specs/coupons.md",
		"**Spec:** [`docs/specs/coupons.md`](../specs/coupons.md). Read it first.": "docs/specs/coupons.md",
		"**Spec:** docs/specs/coupons.md":                                          "docs/specs/coupons.md",
		"**Spec:** the coupons design, section 2":                                  "",
	}
	for line, want := range cases {
		p := mustParsePlan(t, "# Coupons\n\n"+line+"\n\n### Task 1: a\ndo a\n")
		if p.Spec != want {
			t.Errorf("%q: spec %q, want %q", line, p.Spec, want)
		}
		// the line's prose ("read it before your task") is for every worker, so it stays in the preamble
		if !strings.Contains(p.Preamble, line) {
			t.Errorf("%q: the Spec line left the preamble %q", line, p.Preamble)
		}
	}
	if p := mustParsePlan(t, "# Coupons\n\n### Task 1: a\n**Spec:** `x.md`\n"); p.Spec != "" {
		t.Fatalf("a Spec line inside a task is task text, got spec %q", p.Spec)
	}
}

func TestParsePlanWithoutPreamble(t *testing.T) {
	src := "# Coupon codes\n\n**Verify:** `task test`\n**Setup:** `task worktree:prepare`\n\n### Task 1: a\ndo a\n"
	p := mustParsePlan(t, src)
	if p.Preamble != "" {
		t.Fatalf("a header holding only the title and commands has an empty preamble, got %q", p.Preamble)
	}
}

func TestParsePlanTaskText(t *testing.T) {
	src := "## Task 1: first\n**Depends on:** none\n\nline one\nline two\n\n### Task 2\nsecond body\n"
	p := mustParsePlan(t, src)
	if len(p.Tasks) != 2 {
		t.Fatalf("both heading levels are tasks, got %d", len(p.Tasks))
	}
	if p.Tasks[0].Label != "first" || p.Tasks[0].Description != "line one\nline two" {
		t.Fatalf("task 1 = %q / %q", p.Tasks[0].Label, p.Tasks[0].Description)
	}
	if p.Tasks[1].Label != "Task 2" || p.Tasks[1].Description != "second body" {
		t.Fatalf("task 2 = %q / %q", p.Tasks[1].Label, p.Tasks[1].Description)
	}
}

func TestParsePlanIgnoresFencedLines(t *testing.T) {
	src := "### Task 1: write the parser test\n\n```markdown\n### Task 2: sample\n**Depends on:** none\n**Verify:** `go test ./...`\n```\n\n### Task 2: real\n"
	p := mustParsePlan(t, src)
	if len(p.Tasks) != 2 || p.Tasks[1].Label != "real" {
		t.Fatalf("a fenced heading is not a task, got %v", depLists(p.Tasks))
	}
	if !strings.Contains(p.Tasks[0].Description, "### Task 2: sample") {
		t.Fatalf("fenced lines stay in the task text, got %q", p.Tasks[0].Description)
	}
	if want := []string{"t-1:", "t-2:t-1"}; !reflect.DeepEqual(depLists(p.Tasks), want) {
		t.Fatalf("got %v, want %v", depLists(p.Tasks), want)
	}
}

func TestParsePlanFenceOpenedOnAListItem(t *testing.T) {
	src := "### Task 1: a\n- run:\n- ```bash\n  go test ./pkg/x\n  ```\n\n### Task 2: b\n**Depends on:** none\n\n### Task 3: c\n"
	p := mustParsePlan(t, src)
	if want := []string{"t-1:", "t-2:", "t-3:t-2"}; !reflect.DeepEqual(depLists(p.Tasks), want) {
		t.Fatalf("the list item's closing fence must not open a new one, got %v, want %v", depLists(p.Tasks), want)
	}
}

// engine F3: two shapes that parsed before the fence fix must still parse, and a fence left open to the end of
// the plan is refused rather than folding every later task into the one it opened in
func TestParsePlanFenceShapes(t *testing.T) {
	for name, src := range map[string]string{
		"nested same-length fences":  "### Task 1: a\n```markdown\n# Doc\n```bash\ngo test\n```\n```\n\n### Task 2: b\n\n### Task 3: c\n",
		"inline span on a list item": "### Task 1: a\n- ```go test ./...``` must pass\n\n### Task 2: b\n\n### Task 3: c\n",
	} {
		t.Run(name, func(t *testing.T) {
			p := mustParsePlan(t, src)
			if want := []string{"t-1:", "t-2:t-1", "t-3:t-2"}; !reflect.DeepEqual(depLists(p.Tasks), want) {
				t.Fatalf("got %v, want %v", depLists(p.Tasks), want)
			}
		})
	}
}

// engine F4: a Depends line after prose is neither applied nor refused, so the task keeps its default edge
func TestParsePlanRefusesDependsAfterProse(t *testing.T) {
	src := "### Task 1: a\n**Depends on:** none\n\n### Task 2: b\n**Depends on:** none\n\n### Task 3: c\nUses the parser.\n**Depends on:** Task 1 (uses the parser it adds)\n"
	if _, err := ParsePlan(src); err == nil || !strings.Contains(err.Error(), "must be the first line under its heading") {
		t.Fatalf("want the Depends placement error, got %v", err)
	}
}

// engine F5: a task heading written with one # folds into the task before it
func TestParsePlanRefusesASingleHashTaskHeading(t *testing.T) {
	src := "### Task 1: a\ndo a\n\n# Task 2: b\n**Depends on:** none\ndo b\n"
	if _, err := ParsePlan(src); err == nil || !strings.Contains(err.Error(), "is not a task heading") {
		t.Fatalf("want the near-miss heading error, got %v", err)
	}
}

func TestParsePlanTitleMayStartWithTask(t *testing.T) {
	p := mustParsePlan(t, "# Task 3 follow-ups: sessions find\n\n### Task 1: a\ndo a\n")
	if p.Title != "Task 3 follow-ups: sessions find" || len(p.Tasks) != 1 {
		t.Fatalf("want the title read and one task, got title %q, %d tasks", p.Title, len(p.Tasks))
	}
	// only the title line is spared: a second one-# Task line before the tasks is still a near-miss
	if _, err := ParsePlan("# Plan\n# Task 1: a\ndo a\n"); err == nil || !strings.Contains(err.Error(), "is not a task heading") {
		t.Fatalf("want the near-miss heading error, got %v", err)
	}
}

func TestParsePlanRefusesAnUnclosedFence(t *testing.T) {
	src := "### Task 1: a\n```bash\ngo test\n\n### Task 2: b\n"
	if _, err := ParsePlan(src); err == nil || !strings.Contains(err.Error(), "never closed") {
		t.Fatalf("want an unclosed-fence error, got %v", err)
	}
}

func TestParsePlanFenceClosesOnlyOnALongEnoughRun(t *testing.T) {
	src := "### Task 1: a\n````markdown\n```md\n### Task 9: sample\n```\n````\n\n### Task 2: b\n"
	p := mustParsePlan(t, src)
	if want := []string{"t-1:", "t-2:t-1"}; !reflect.DeepEqual(depLists(p.Tasks), want) {
		t.Fatalf("an inner ``` block must not close a ```` fence, got %v, want %v", depLists(p.Tasks), want)
	}
	if !strings.Contains(p.Tasks[0].Description, "### Task 9: sample") {
		t.Fatalf("fenced lines stay in the task text, got %q", p.Tasks[0].Description)
	}
}

// a near-miss heading would otherwise fold the task into the one before it
func TestParsePlanRefusesANearMissTaskHeading(t *testing.T) {
	for _, heading := range []string{"### Task 3 - c", "#### Task 3: c", " ### Task 3: c", "### task 3: c"} {
		t.Run(heading, func(t *testing.T) {
			_, err := ParsePlan("### Task 1: a\nx\n### Task 2: b\ny\n" + heading + "\nz\n")
			if err == nil || !strings.Contains(err.Error(), "not a task heading") {
				t.Fatalf("got err %v, want %q refused", err, heading)
			}
		})
	}
}

func TestParsePlanStripsABOM(t *testing.T) {
	p := mustParsePlan(t, "\xef\xbb\xbf**Verify:** `go test ./...`\n\n### Task 1: a\nbody\n")
	if p.Verify != "go test ./..." || p.Preamble != "" {
		t.Fatalf("got verify %q, preamble %q", p.Verify, p.Preamble)
	}
}

func TestParsePlanCRLF(t *testing.T) {
	p := mustParsePlan(t, "**Verify:** `go test ./...`\r\n\r\n### Task 1: a\r\nbody\r\n### Task 2: b\r\n**Depends on:** none\r\n")
	if p.Verify != "go test ./..." || p.Tasks[0].Label != "a" || p.Tasks[0].Description != "body" {
		t.Fatalf("got verify %q, task 1 %q / %q", p.Verify, p.Tasks[0].Label, p.Tasks[0].Description)
	}
	if want := []string{"t-1:", "t-2:"}; !reflect.DeepEqual(depLists(p.Tasks), want) {
		t.Fatalf("got %v, want %v", depLists(p.Tasks), want)
	}
}

func TestPlanFormatParses(t *testing.T) {
	for _, skill := range []string{PlanSkill_WritingPlans, PlanSkill_Plan} {
		p := mustParsePlan(t, PlanFormatFor(skill))
		if want := []string{"t-1:", "t-2:t-1", "t-3:t-1"}; !reflect.DeepEqual(depLists(p.Tasks), want) {
			t.Fatalf("%s: the format's own example must parse as documented, got %v", skill, depLists(p.Tasks))
		}
		if p.Verify == "" || p.Setup == "" || p.Check == "" || p.Final == "" || p.Prototype == "" {
			t.Fatalf("%s: the example shows Verify, Setup, Check, Final and Prototype, got %q / %q / %q / %q / %q", skill, p.Verify, p.Setup, p.Check, p.Final, p.Prototype)
		}
		if p.EffortOID != "<oid>" || !reflect.DeepEqual(p.Tasks[0].Chunks, []string{"<exact chunk label>"}) {
			t.Fatalf("%s: the example shows an Effort line and a Chunk line, got %q / %v", skill, p.EffortOID, p.Tasks[0].Chunks)
		}
	}
}

// writing-plans names each task's tests in the plan; under arc:plan the worker picks them, so its format lists none
func TestPlanFormatForSwitchesTheTaskTestsRule(t *testing.T) {
	if PlanFormatFor(PlanSkill_WritingPlans) != PlanFormat || PlanFormatFor("") != PlanFormat {
		t.Fatal("writing-plans and a run from before the setting keep PlanFormat")
	}
	wp, plan := PlanFormatFor(PlanSkill_WritingPlans), PlanFormatFor(PlanSkill_Plan)
	if !strings.Contains(wp, planFocusedTestsRule) || !strings.Contains(wp, planTaskBodyWritingPlans) {
		t.Fatalf("the writing-plans format lists each task's focused tests:\n%s", wp)
	}
	if strings.Contains(plan, planFocusedTestsRule) || strings.Contains(plan, planTaskBodyWritingPlans) || !strings.Contains(plan, planTaskBodyPlan) {
		t.Fatalf("the arc:plan format lists no tests and shows a task as what to build plus its acceptance criteria:\n%s", plan)
	}
}

// a worker runs what its task names, so a plan that names whole packages repeats Verify's work in every task
func TestPlanFormatKeepsTaskTestsFocused(t *testing.T) {
	if !strings.Contains(PlanFormat, "never a whole package or the full suite") {
		t.Fatalf("the format must keep a task's tests to the focused ones:\n%s", PlanFormat)
	}
}

// leads left off the tests and callers a task breaks, and the plan review sent the plan back for them (workflow scan p1)
func TestPlanFormatFilesLineListsWhatTheChangeBreaks(t *testing.T) {
	if !strings.Contains(PlanFormat, "every test, scenario step or caller the change breaks") {
		t.Fatalf("the Files line must name the tests, scenario steps and callers a task's change breaks:\n%s", PlanFormat)
	}
}

func node(id string, deps ...string) waveobj.TaskNode {
	return waveobj.TaskNode{ID: id, Label: id, Deps: deps}
}

func TestLanes(t *testing.T) {
	cases := []struct {
		name    string
		tasks   []waveobj.TaskNode
		lanes   [][]string
		longest int
	}{
		{"chain", []waveobj.TaskNode{node("t-1"), node("t-2", "t-1"), node("t-3", "t-2")}, [][]string{{"t-1", "t-2", "t-3"}}, 3},
		{"fork", []waveobj.TaskNode{node("t-1"), node("t-2", "t-1"), node("t-3", "t-1")}, [][]string{{"t-1"}, {"t-2"}, {"t-3"}}, 2},
		{"join", []waveobj.TaskNode{node("t-1"), node("t-2"), node("t-3", "t-1", "t-2")}, [][]string{{"t-1"}, {"t-2"}, {"t-3"}}, 2},
		{"independent", []waveobj.TaskNode{node("t-1"), node("t-2"), node("t-3", "t-2")}, [][]string{{"t-1"}, {"t-2", "t-3"}}, 2},
		{"a fork branch continues as its own chain", []waveobj.TaskNode{node("t-1"), node("t-2", "t-1"), node("t-3", "t-1"), node("t-4", "t-3")}, [][]string{{"t-1"}, {"t-2"}, {"t-3", "t-4"}}, 3},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := Lanes(c.tasks); !reflect.DeepEqual(got, c.lanes) {
				t.Fatalf("lanes = %v, want %v", got, c.lanes)
			}
			if got := LongestChain(c.tasks); got != c.longest {
				t.Fatalf("longest chain = %d, want %d", got, c.longest)
			}
		})
	}
}

func TestParsePlanEffortAndChunks(t *testing.T) {
	src := "# Tracker\n\n**Effort:** effort:5d11f853\n**Verify:** `task test`\n\nNever edit docs/.\n\n" +
		"### Task 1: a\n**Depends on:** none\n**Chunk:** #8 first\n**Chunk:** #6 second\n\ndo a\n\n" +
		"### Task 2: b\n**Depends on:** none\ndo b\n\n" +
		"### Task 3: c\n**Chunk:** #12 third\ndo c\n"
	p := mustParsePlan(t, src)
	if p.EffortOID != "5d11f853" {
		t.Fatalf("effort = %q, want the oid without its prefix", p.EffortOID)
	}
	if got := p.Tasks[0].Chunks; !reflect.DeepEqual(got, []string{"#8 first", "#6 second"}) {
		t.Fatalf("task 1 chunks = %v", got)
	}
	if len(p.Tasks[1].Chunks) != 0 {
		t.Fatalf("task 2 names no chunk, got %v", p.Tasks[1].Chunks)
	}
	if got := p.Tasks[2].Chunks; !reflect.DeepEqual(got, []string{"#12 third"}) {
		t.Fatalf("a Chunk line first under a heading with no Depends line counts, got %v", got)
	}
	if got := depLists(p.Tasks); !reflect.DeepEqual(got, []string{"t-1:", "t-2:", "t-3:t-2"}) {
		t.Fatalf("chunk lines must not disturb dependencies, got %v", got)
	}
	if p.Tasks[0].Description != "do a" || p.Tasks[2].Description != "do c" {
		t.Fatalf("the Chunk lines are not task text, got %q / %q", p.Tasks[0].Description, p.Tasks[2].Description)
	}
	if p.Preamble != "Never edit docs/." {
		t.Fatalf("the Effort line is not preamble text, got %q", p.Preamble)
	}
}

func TestParsePlanBareEffortOID(t *testing.T) {
	p := mustParsePlan(t, "**Effort:** 5d11f853\n\n### Task 1: a\ndo a\n")
	if p.EffortOID != "5d11f853" {
		t.Fatalf("effort = %q", p.EffortOID)
	}
}

func TestParsePlanChunkWithoutEffortRejected(t *testing.T) {
	_, err := ParsePlan("### Task 1: a\ndo a\n\n### Task 2: second\n**Chunk:** #8 x\ndo b\n")
	if err == nil || !strings.Contains(err.Error(), "task 2") || !strings.Contains(err.Error(), "Effort") {
		t.Fatalf("a Chunk line with no Effort line must be refused naming the task, got %v", err)
	}
}

func TestParsePlanEffortRejects(t *testing.T) {
	for name, src := range map[string]string{
		"backticks":      "**Effort:** `effort:abc`\n### Task 1: a\nx\n",
		"empty":          "**Effort:**\n### Task 1: a\nx\n",
		"twice":          "**Effort:** a\n**Effort:** b\n### Task 1: a\nx\n",
		"empty chunk":    "**Effort:** a\n### Task 1: a\n**Chunk:**\nx\n",
		"repeated chunk": "**Effort:** a\n### Task 1: a\n**Chunk:** c\n**Chunk:** c\nx\n",
	} {
		if _, err := ParsePlan(src); err == nil {
			t.Fatalf("%s: want an error", name)
		}
	}
}

func TestParsePlanChunkLineLaterIsTaskText(t *testing.T) {
	src := "**Effort:** e1\n\n### Task 1: a\n**Depends on:** none\nsome text\n**Chunk:** late\n"
	p := mustParsePlan(t, src)
	if len(p.Tasks[0].Chunks) != 0 || !strings.Contains(p.Tasks[0].Description, "**Chunk:** late") {
		t.Fatalf("a Chunk line after task text is task text, got chunks %v, description %q", p.Tasks[0].Chunks, p.Tasks[0].Description)
	}
}

// a Depends line after a Chunk, Model or Files line would otherwise be dropped, keeping the implicit edge to the
// task before while the worker's prompt names another
func TestParsePlanRefusesADependsLineAfterTheTaskHead(t *testing.T) {
	for name, head := range map[string]string{
		"after Files": "**Files:** `c.go`\n",
		"after Chunk": "**Chunk:** early\n",
		"after Model": "**Model:** claude-opus-5\n",
		"twice":       "**Depends on:** none\n",
	} {
		t.Run(name, func(t *testing.T) {
			src := "**Effort:** e1\n\n### Task 1: a\nx\n### Task 2: b\n**Depends on:** none\ny\n### Task 3: c\n" + head + "**Depends on:** Task 1 (uses the parser it adds)\nz\n"
			if _, err := ParsePlan(src); err == nil || !strings.Contains(err.Error(), "first line under its heading") {
				t.Fatalf("got err %v, want the late Depends line refused", err)
			}
		})
	}
}

func TestParsePlanFinalAndPrototype(t *testing.T) {
	src := "# Board\n\n**Verify:** `task test`\n**Final:** `node scripts/cdp/final-verify.mjs board`\n**Prototype:** .superpowers/design/board/board.dc.html\n\n### Task 1: a\ndo a\n"
	p := mustParsePlan(t, src)
	if p.Final != "node scripts/cdp/final-verify.mjs board" || p.Prototype != ".superpowers/design/board/board.dc.html" {
		t.Fatalf("got final %q, prototype %q", p.Final, p.Prototype)
	}
	if strings.Contains(p.Preamble, "Final") || strings.Contains(p.Preamble, "Prototype") {
		t.Fatalf("the Final and Prototype lines are not preamble text, got %q", p.Preamble)
	}
}

func TestParsePlanFinalRejects(t *testing.T) {
	for name, src := range map[string]string{
		"a second Final line":     "**Final:** `a`\n**Final:** `b`\n\n### Task 1: a\n",
		"Final without backticks": "**Final:** node x.mjs\n\n### Task 1: a\n",
		"a second Prototype line": "**Prototype:** a.html\n**Prototype:** b.html\n\n### Task 1: a\n",
		"Prototype in backticks":  "**Prototype:** `a.html`\n\n### Task 1: a\n",
		"an empty Prototype line": "**Prototype:**\n\n### Task 1: a\n",
	} {
		if _, err := ParsePlan(src); err == nil {
			t.Fatalf("%s: want an error", name)
		}
	}
}

func TestParsePlanFilesOverlap(t *testing.T) {
	accepted := []struct{ name, src string }{
		{"no Files lines", "### Task 1: a\n### Task 2: b\n**Depends on:** none\n"},
		{"only one task lists the file", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** none\nedits pkg/a.go\n"},
		{"direct Depends", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** Task 1\n**Files:** `pkg/a.go`\n"},
		{"implicit Depends on the previous task", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Files:** `pkg/a.go`\n"},
		{"transitive Depends", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** Task 1 (calls a)\n**Files:** `pkg/b.go`\n### Task 3: c\n**Depends on:** Task 2 (calls b)\n**Files:** `pkg/a.go`, `pkg/c.go`\n"},
		{"different files side by side", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** none\n**Files:** `pkg/b.go`\n"},
	}
	for _, c := range accepted {
		t.Run(c.name, func(t *testing.T) {
			mustParsePlan(t, c.src)
		})
	}
	refused := []struct {
		name, src string
		errParts  []string
	}{
		{"unordered tasks", "### Task 1: one\n**Files:** `pkg/a.go`\n### Task 2: two\n**Depends on:** none\n**Files:** `pkg/b.go`, `pkg/a.go`\n",
			[]string{"1 (one)", "2 (two)", "pkg/a.go", "Depends on"}},
		{"siblings of one parent", "### Task 1: one\n### Task 2: two\n**Depends on:** Task 1\n**Files:** `x.ts`\n### Task 3: three\n**Depends on:** Task 1\n**Files:** `x.ts`\n",
			[]string{"2 (two)", "3 (three)", "x.ts"}},
		{"slashes and dot segments are normalised", "### Task 1: one\n**Files:** `pkg\\a.go`\n### Task 2: two\n**Depends on:** none\n**Files:** `./pkg//a.go`\n",
			[]string{"pkg/a.go"}},
		{"a second Files line continues the list", "### Task 1: one\n**Files:** `pkg/a.go`\n### Task 2: two\n**Depends on:** none\n**Files:** `pkg/b.go`\n**Files:** `pkg/a.go`\n",
			[]string{"pkg/a.go"}},
		{"paths without backticks", "### Task 1: one\n**Files:** pkg/a.go, pkg/b.go\n", []string{"task 1", "backticks"}},
		{"an empty Files line", "### Task 1: one\n**Files:**\n", []string{"task 1", "backticks"}},
		{"an absolute path", "### Task 1: one\n**Files:** `/abs/a.go`\n", []string{"relative to the repo root"}},
	}
	for _, c := range refused {
		t.Run(c.name, func(t *testing.T) {
			_, err := ParsePlan(c.src)
			if err == nil {
				t.Fatal("want an error")
			}
			for _, part := range c.errParts {
				if !strings.Contains(err.Error(), part) {
					t.Fatalf("error %q should name %q", err, part)
				}
			}
		})
	}
}

func TestParsePlanFilesLineStaysInTheTaskText(t *testing.T) {
	p := mustParsePlan(t, "**Effort:** effort:abc\n\n### Task 1: a\n**Depends on:** none\n**Files:** `pkg/a.go`\n**Chunk:** #1 x\ndo a\n")
	if want := "**Files:** `pkg/a.go`\ndo a"; p.Tasks[0].Description != want {
		t.Fatalf("got description %q, want %q", p.Tasks[0].Description, want)
	}
	if !reflect.DeepEqual(p.Tasks[0].Chunks, []string{"#1 x"}) {
		t.Fatalf("a Chunk line after the Files line is still read, got %v", p.Tasks[0].Chunks)
	}
}

func TestParsePlanDependsReasons(t *testing.T) {
	accepted := []struct{ name, src, want string }{
		{"shared file and no reason", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** Task 1\n**Files:** `pkg/a.go`, `pkg/b.go`\n", "t-1"},
		{"no shared file with a reason", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** Task 1 (uses the topOf rows it adds)\n**Files:** `pkg/b.go`\n", "t-1"},
		{"a reason holding commas and parentheses", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** Task 1 (calls parse(x), then lanes)\n**Files:** `pkg/b.go`\n", "t-1"},
		{"a mixed list", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** none\n**Files:** `pkg/b.go`\n### Task 3: c\n**Depends on:** Task 1 (uses X), Task 2\n**Files:** `pkg/b.go`, `pkg/c.go`\n", "t-1,t-2"},
		{"the implicit edge", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Files:** `pkg/b.go`\n", "t-1"},
		{"the dependent task has no Files line", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** Task 1\n", "t-1"},
		{"the task it waits on has no Files line", "### Task 1: a\n### Task 2: b\n**Depends on:** Task 1\n**Files:** `pkg/b.go`\n", "t-1"},
	}
	for _, c := range accepted {
		t.Run(c.name, func(t *testing.T) {
			p := mustParsePlan(t, c.src)
			if got := strings.Join(p.Tasks[len(p.Tasks)-1].Deps, ","); got != c.want {
				t.Fatalf("the reason is dropped and the ids stay, got %q, want %q", got, c.want)
			}
		})
	}
	refused := []struct {
		name, src string
		errParts  []string
	}{
		{"no shared file and no reason", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: fixtures\n**Depends on:** none\n**Files:** `pkg/b.go`\n### Task 3: evidence\n**Depends on:** Task 2\n**Files:** `pkg/c.go`\n",
			[]string{"task 3 (evidence)", "task 2 (fixtures)", "share no path", "parentheses", "drop the edge", "scenario"}},
		{"the bare half of a mixed list", "### Task 1: a\n**Files:** `pkg/a.go`\n### Task 2: b\n**Depends on:** none\n**Files:** `pkg/b.go`\n### Task 3: c\n**Depends on:** Task 1 (uses X), Task 2\n**Files:** `pkg/c.go`\n",
			[]string{"task 3 (c)", "task 2 (b)"}},
		{"empty parentheses", "### Task 1: a\n### Task 2: b\n**Depends on:** Task 1 ()\n", []string{"empty", "Task 1"}},
		{"an unclosed reason", "### Task 1: a\n### Task 2: b\n**Depends on:** Task 1 (uses x\n", []string{"Task 1 (uses x"}},
	}
	for _, c := range refused {
		t.Run(c.name, func(t *testing.T) {
			_, err := ParsePlan(c.src)
			if err == nil {
				t.Fatal("want an error")
			}
			for _, part := range c.errParts {
				if !strings.Contains(err.Error(), part) {
					t.Fatalf("error %q should name %q", err, part)
				}
			}
		})
	}
}

func TestTaskFilesReadsBackTheFilesLine(t *testing.T) {
	p := mustParsePlan(t, "# P\n\n### Task 1: a\n**Files:** `pkg/a.go`, `web/b.ts`\n\nDo a.\n")
	if got, want := TaskFiles(p.Tasks[0].Description), []string{"pkg/a.go", "web/b.ts"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("TaskFiles = %v, want %v", got, want)
	}
	if got := TaskFiles("Do a.\n**Files:** pkg/a.go"); got != nil {
		t.Fatalf("an unparseable Files line must add none, got %v", got)
	}
}

func TestFastTrackPlanIsDecidedByTheFilesListed(t *testing.T) {
	// n tasks listing this many distinct files between them, dealt in turn
	tasks := func(n, files int) []waveobj.TaskNode {
		out := make([]waveobj.TaskNode, n)
		for i := range files {
			out[i%n].Description += fmt.Sprintf("**Files:** `pkg/f%d.go`\n", i)
		}
		return out
	}
	for _, c := range []struct {
		name  string
		tasks []waveobj.TaskNode
		want  bool
	}{
		{"many tasks, few files", tasks(9, FullReviewMinFiles-1), true},
		{"one task, many files", tasks(1, FullReviewMinFiles), false},
		{"a file two tasks list counts once", append(tasks(2, FullReviewMinFiles-1), tasks(1, 1)...), true},
		{"a task that lists none", append(tasks(1, 1), waveobj.TaskNode{Description: "add the field"}), false},
	} {
		if got := FastTrackPlan(c.tasks); got != c.want {
			t.Errorf("%s: fast track = %v, want %v", c.name, got, c.want)
		}
	}
}
