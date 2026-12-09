// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentsessions

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

const judgeBudget = 100_000

// the cut keeps what the agent saw and did, and drops what the agent said or framed
func TestCutForJudgeKeepsTurnsCallsAndResultsAndDropsFraming(t *testing.T) {
	path := writeTranscript(t, []string{
		`{"type":"user","uuid":"u1","timestamp":"2026-12-02T10:00:00Z","cwd":"C:\\repo","message":{"role":"user","content":"why does the parser drop rows"}}`,
		`{"type":"user","uuid":"m1","isMeta":true,"timestamp":"2026-12-02T10:00:01Z","message":{"role":"user","content":[{"type":"text","text":"META SKILL BODY"}]}}`,
		`{"type":"assistant","uuid":"a1","timestamp":"2026-12-02T10:00:02Z","message":{"id":"msg1","content":[{"type":"thinking","thinking":"AGENT THINKING"}]}}`,
		`{"type":"assistant","uuid":"a2","timestamp":"2026-12-02T10:00:03Z","message":{"id":"msg1","content":[{"type":"text","text":"AGENT PROSE"}]}}`,
		`{"type":"assistant","uuid":"a3","timestamp":"2026-12-02T10:00:04Z","message":{"id":"msg1","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"grep -c BADROW parser.log"}}]}}`,
		`{"type":"user","uuid":"r1","timestamp":"2026-12-02T10:00:05Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"BASH RESULT 42"}]}}`,
		`{"type":"assistant","uuid":"a4","timestamp":"2026-12-02T10:00:06Z","message":{"id":"msg2","content":[{"type":"tool_use","id":"t2","name":"Write","input":{"file_path":"C:\\repo\\WRITTEN.go","content":"WRITE CONTENT"}}]}}`,
		`{"type":"assistant","uuid":"a5","timestamp":"2026-12-02T10:00:07Z","message":{"id":"msg2","content":[{"type":"tool_use","id":"t3","name":"Edit","input":{"file_path":"C:\\repo\\EDITED.go","old_string":"EDIT OLD","new_string":"EDIT NEW"}}]}}`,
		`{"type":"assistant","uuid":"a6","timestamp":"2026-12-02T10:00:08Z","message":{"id":"msg2","content":[{"type":"tool_use","id":"t4","name":"MultiEdit","input":{"file_path":"C:\\repo\\MULTI.go","edits":[{"old_string":"MULTI OLD","new_string":"MULTI NEW"}]}}]}}`,
		`{"type":"assistant","uuid":"a7","timestamp":"2026-12-02T10:00:09Z","message":{"id":"msg2","content":[{"type":"tool_use","id":"t5","name":"NotebookEdit","input":{"notebook_path":"C:\\repo\\NOTEBOOK.ipynb","new_source":"NOTEBOOK SOURCE"}}]}}`,
		`{"type":"assistant","uuid":"a8","timestamp":"2026-12-02T10:00:10Z","message":{"id":"msg3","content":[{"type":"tool_use","id":"t6","name":"Agent","input":{"description":"AGENT DESCRIPTION","prompt":"AGENT PROMPT"}}]}}`,
		`{"type":"assistant","uuid":"s1","isSidechain":true,"timestamp":"2026-12-02T10:00:11Z","message":{"id":"msgS","content":[{"type":"tool_use","id":"ts","name":"Bash","input":{"command":"SIDECHAIN CALL"}}]}}`,
		`{"type":"user","uuid":"r6","timestamp":"2026-12-02T10:00:12Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t6","content":[{"type":"text","text":"SUBAGENT RESULT"}]}]}}`,
		`{"type":"assistant","uuid":"a9","timestamp":"2026-12-02T10:00:13Z","message":{"id":"msg4","content":[{"type":"tool_use","id":"t7","name":"TodoWrite","input":{"todos":[{"content":"TODO ITEM","status":"pending"}]}}]}}`,
		`{"type":"assistant","uuid":"a10","timestamp":"2026-12-02T10:00:14Z","message":{"id":"msg5","content":[{"type":"tool_use","id":"t8","name":"AskUserQuestion","input":{"questions":[{"question":"ASKED QUESTION","header":"h","options":[{"label":"ASK OPTION","description":"ASK OPTION WHY"}]}]}}]}}`,
		`{"type":"user","uuid":"r8","timestamp":"2026-12-02T10:00:15Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t8","content":"ASK ANSWER"}]}}`,
		`{"type":"user","uuid":"u2","timestamp":"2026-12-02T10:00:16Z","message":{"role":"user","content":"SECOND PROMPT"}}`,
		`{"type":"assistant","uuid":"a11","timestamp":"2026-12-02T10:00:17Z","message":{"id":"msg6","content":[{"type":"text","text":"JUDGED PROPOSAL"}]}}`,
	})
	cut, err := CutForJudge(path, "claude", false, judgeBudget)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		text string
		kept bool
	}{
		{"why does the parser drop rows", true},
		{"SECOND PROMPT", true},
		{"grep -c BADROW parser.log", true},
		{"BASH RESULT 42", true},
		{"WRITTEN.go", true},
		{"EDITED.go", true},
		{"MULTI.go", true},
		{"NOTEBOOK.ipynb", true},
		{"AGENT DESCRIPTION", true},
		{"SUBAGENT RESULT", true},
		{"ASKED QUESTION", true},
		{"ASK ANSWER", true},
		{"META SKILL BODY", false},
		{"AGENT THINKING", false},
		{"AGENT PROSE", false},
		{"WRITE CONTENT", false},
		{"EDIT OLD", false},
		{"EDIT NEW", false},
		{"MULTI OLD", false},
		{"NOTEBOOK SOURCE", false},
		{"AGENT PROMPT", false},
		{"SIDECHAIN CALL", false},
		{"TODO ITEM", false},
		{"ASK OPTION", false},
		{"JUDGED PROPOSAL", false},
	}
	for _, c := range cases {
		if got := strings.Contains(cut.Text, c.text); got != c.kept {
			t.Errorf("cut holds %q = %v, want %v", c.text, got, c.kept)
		}
	}
	if cut.Judged.Text != "JUDGED PROPOSAL" || cut.Judged.Uuid != "a11" || cut.Judged.Ts != 1796205617000 {
		t.Errorf("judged = %+v", cut.Judged)
	}
	if cut.Cwd != `C:\repo` {
		t.Errorf("cwd = %q", cut.Cwd)
	}
	if cut.Tokens != len(cut.Text)/4 {
		t.Errorf("tokens = %d, want len/4 = %d", cut.Tokens, len(cut.Text)/4)
	}
}

func TestCutForJudgeStartsAtTheLastCompactionWithItsSummary(t *testing.T) {
	path := writeTranscript(t, []string{
		`{"type":"user","uuid":"u0","timestamp":"2026-12-02T09:00:00Z","message":{"role":"user","content":"BEFORE FIRST COMPACTION"}}`,
		`{"type":"system","subtype":"compact_boundary","uuid":"c1","timestamp":"2026-12-02T09:10:00Z"}`,
		`{"type":"user","uuid":"s1","isCompactSummary":true,"timestamp":"2026-12-02T09:10:01Z","message":{"role":"user","content":"OLD SUMMARY"}}`,
		`{"type":"user","uuid":"u1","timestamp":"2026-12-02T09:20:00Z","message":{"role":"user","content":"BETWEEN COMPACTIONS"}}`,
		`{"type":"system","subtype":"compact_boundary","uuid":"c2","timestamp":"2026-12-02T09:30:00Z"}`,
		`{"type":"user","uuid":"s2","isCompactSummary":true,"timestamp":"2026-12-02T09:30:01Z","message":{"role":"user","content":"LATEST SUMMARY"}}`,
		`{"type":"user","uuid":"u2","timestamp":"2026-12-02T09:40:00Z","message":{"role":"user","content":"AFTER COMPACTION"}}`,
		`{"type":"assistant","uuid":"a1","timestamp":"2026-12-02T09:41:00Z","message":{"id":"m1","content":[{"type":"text","text":"the answer"}]}}`,
	})
	cut, err := CutForJudge(path, "claude", false, judgeBudget)
	if err != nil {
		t.Fatal(err)
	}
	for _, gone := range []string{"BEFORE FIRST COMPACTION", "OLD SUMMARY", "BETWEEN COMPACTIONS"} {
		if strings.Contains(cut.Text, gone) {
			t.Errorf("cut holds %q from before the last compaction", gone)
		}
	}
	summary := strings.Index(cut.Text, compactSummaryHeading)
	if summary < 0 || !strings.Contains(cut.Text[summary:], "LATEST SUMMARY") {
		t.Errorf("cut lacks the labelled summary:\n%s", cut.Text)
	}
	if !strings.Contains(cut.Text, "AFTER COMPACTION") {
		t.Errorf("cut lacks the prompt after the compaction:\n%s", cut.Text)
	}
}

func TestCutForJudgeJudgedMessage(t *testing.T) {
	prompt := `{"type":"user","uuid":"u1","timestamp":"2026-12-02T10:00:00Z","message":{"role":"user","content":"FIRST PROMPT"}}`
	call := `{"type":"assistant","uuid":"a1","timestamp":"2026-12-02T10:00:01Z","message":{"id":"m1","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"go test ./..."}}]}}`
	result := `{"type":"user","uuid":"r1","timestamp":"2026-12-02T10:00:02Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"FAIL TestX"}]}}`
	reply := func(uuid, id, text string) string {
		return `{"type":"assistant","uuid":"` + uuid + `","timestamp":"2026-12-02T10:00:03Z","message":{"id":"` + id + `","content":[{"type":"text","text":"` + text + `"}]}}`
	}
	cases := []struct {
		name        string
		lines       []string
		working     bool
		wantText    string
		wantSubject string
		wantUuid    string
		wantInCut   string
	}{
		{
			name:        "the text that ended the turn, its blocks joined",
			lines:       []string{prompt, call, result, reply("a2", "m2", "# Three targeted fixes\\n\\nFirst fix the parser."), reply("a3", "m2", "Then the test.")},
			wantText:    "# Three targeted fixes\n\nFirst fix the parser.\nThen the test.",
			wantSubject: "Three targeted fixes",
			wantUuid:    "a3",
			wantInCut:   "FAIL TestX",
		},
		{
			name:        "no heading: the first sentence",
			lines:       []string{prompt, reply("a2", "m2", "The parser drops rows with a BOM. Fix it in the reader.")},
			wantText:    "The parser drops rows with a BOM. Fix it in the reader.",
			wantSubject: "The parser drops rows with a BOM.",
			wantUuid:    "a2",
		},
		{
			name:        "a long first sentence is clipped",
			lines:       []string{prompt, reply("a2", "m2", "Replace the hand-rolled CSV reader with encoding/csv and add a BOM-stripping wrapper around it")},
			wantText:    "Replace the hand-rolled CSV reader with encoding/csv and add a BOM-stripping wrapper around it",
			wantSubject: "Replace the hand-rolled CSV reader with encoding/csv and ad…",
			wantUuid:    "a2",
		},
		{
			name:        "a # line inside a backtick fence is not a heading",
			lines:       []string{prompt, reply("a2", "m2", "Run the install first. Then build.\\n```bash\\n# install deps\\nnpm ci\\n```")},
			wantText:    "Run the install first. Then build.\n```bash\n# install deps\nnpm ci\n```",
			wantSubject: "Run the install first.",
			wantUuid:    "a2",
		},
		{
			name:        "a # line inside a tilde fence is not a heading",
			lines:       []string{prompt, reply("a2", "m2", "Run the install first. Then build.\\n~~~\\n# install deps\\n~~~")},
			wantText:    "Run the install first. Then build.\n~~~\n# install deps\n~~~",
			wantSubject: "Run the install first.",
			wantUuid:    "a2",
		},
		{
			name:        "a message opening with a fence: the first prose line after it",
			lines:       []string{prompt, reply("a2", "m2", "```go\\nx := 1\\n```\\nThe fix sets x. Then test.")},
			wantText:    "```go\nx := 1\n```\nThe fix sets x. Then test.",
			wantSubject: "The fix sets x.",
			wantUuid:    "a2",
		},
		{
			name:        "a real heading after a fenced # line wins",
			lines:       []string{prompt, reply("a2", "m2", "Intro.\\n```bash\\n# not this\\n```\\n## The real plan\\nText.")},
			wantText:    "Intro.\n```bash\n# not this\n```\n## The real plan\nText.",
			wantSubject: "The real plan",
			wantUuid:    "a2",
		},
		{
			name:        "an abbreviation does not end the first sentence",
			lines:       []string{prompt, reply("a2", "m2", "Use the cache, e.g. the bench run. Then ship.")},
			wantText:    "Use the cache, e.g. the bench run. Then ship.",
			wantSubject: "Use the cache, e.g. the bench run.",
			wantUuid:    "a2",
		},
		{
			name: "a turn that ended on a question: the question and its options",
			lines: []string{prompt, reply("a2", "m2", "Two ways forward."),
				`{"type":"assistant","uuid":"a3","timestamp":"2026-12-02T10:00:04Z","message":{"id":"m2","content":[{"type":"tool_use","id":"t9","name":"AskUserQuestion","input":{"questions":[{"question":"Which reader should the parser use?","header":"Reader","options":[{"label":"encoding/csv","description":"stdlib, strips nothing"},{"label":"Keep ours","description":"patch the BOM case"}]}]}}]}}`,
			},
			wantText:    "Which reader should the parser use?\n- encoding/csv: stdlib, strips nothing\n- Keep ours: patch the BOM case",
			wantSubject: "Which reader should the parser use?",
			wantUuid:    "a3",
		},
		{
			name: "working: the turn after the latest prompt is left out",
			lines: []string{prompt, reply("a2", "m2", "The earlier answer."),
				`{"type":"user","uuid":"u2","timestamp":"2026-12-02T10:01:00Z","message":{"role":"user","content":"UNFINISHED PROMPT"}}`,
				`{"type":"assistant","uuid":"a4","timestamp":"2026-12-02T10:01:01Z","message":{"id":"m4","content":[{"type":"text","text":"half a turn"}]}}`,
			},
			working:     true,
			wantText:    "The earlier answer.",
			wantSubject: "The earlier answer.",
			wantUuid:    "a2",
		},
		{
			name: "working and steered: a message typed mid-turn does not start a turn",
			lines: []string{prompt, reply("a2", "m2", "The earlier answer."),
				`{"type":"user","uuid":"u2","timestamp":"2026-12-02T10:01:00Z","message":{"role":"user","content":"UNFINISHED PROMPT"}}`,
				`{"type":"assistant","uuid":"a4","timestamp":"2026-12-02T10:01:01Z","message":{"id":"m4","content":[{"type":"text","text":"Let me read the config first."}]}}`,
				`{"type":"assistant","uuid":"a5","timestamp":"2026-12-02T10:01:02Z","message":{"id":"m4","content":[{"type":"tool_use","id":"t5","name":"Read","input":{"file_path":"config.json"}}]}}`,
				`{"type":"user","uuid":"r5","timestamp":"2026-12-02T10:01:03Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t5","content":"CONFIG"}]}}`,
				`{"type":"attachment","uuid":"q1","timestamp":"2026-12-02T10:01:04Z","attachment":{"type":"queued_command","prompt":"STEER","commandMode":"prompt","origin":{"kind":"human"}}}`,
			},
			working:     true,
			wantText:    "The earlier answer.",
			wantSubject: "The earlier answer.",
			wantUuid:    "a2",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			cut, err := CutForJudge(writeTranscript(t, c.lines), "claude", c.working, judgeBudget)
			if err != nil {
				t.Fatal(err)
			}
			if cut.Judged.Text != c.wantText {
				t.Errorf("text = %q\nwant %q", cut.Judged.Text, c.wantText)
			}
			if cut.Judged.Subject != c.wantSubject {
				t.Errorf("subject = %q, want %q", cut.Judged.Subject, c.wantSubject)
			}
			if cut.Judged.Uuid != c.wantUuid {
				t.Errorf("uuid = %q, want %q", cut.Judged.Uuid, c.wantUuid)
			}
			if !strings.Contains(cut.Text, "FIRST PROMPT") || !strings.Contains(cut.Text, c.wantInCut) {
				t.Errorf("cut lacks the prompt or %q:\n%s", c.wantInCut, cut.Text)
			}
			if strings.Contains(cut.Text, "UNFINISHED PROMPT") {
				t.Errorf("cut holds the unfinished turn:\n%s", cut.Text)
			}
		})
	}
}

func TestCutForJudgeHasNoFinishedTurn(t *testing.T) {
	prompt := `{"type":"user","uuid":"u1","timestamp":"2026-12-02T10:00:00Z","message":{"role":"user","content":"do the thing"}}`
	cases := []struct {
		name    string
		lines   []string
		working bool
	}{
		{"only a prompt", []string{prompt}, false},
		{"only a subagent's text", []string{prompt, `{"type":"assistant","uuid":"s1","isSidechain":true,"timestamp":"2026-12-02T10:00:01Z","message":{"id":"m1","content":[{"type":"text","text":"sub"}]}}`}, false},
		{"working on its first turn", []string{prompt, `{"type":"assistant","uuid":"a1","timestamp":"2026-12-02T10:00:01Z","message":{"id":"m1","content":[{"type":"text","text":"half"}]}}`}, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if _, err := CutForJudge(writeTranscript(t, c.lines), "claude", c.working, judgeBudget); !errors.Is(err, ErrNoFinishedTurn) {
				t.Fatalf("err = %v, want ErrNoFinishedTurn", err)
			}
		})
	}
}

// over budget, the oldest results go first and the newest stay whole; only then do the oldest turns go
func TestCutForJudgeKeepsWithinBudget(t *testing.T) {
	oldResult, newResult := strings.Repeat("A", 4000), strings.Repeat("B", 4000)
	oldPrompt, newPrompt := strings.Repeat("P", 4000), strings.Repeat("Q", 4000)
	results := writeTranscript(t, []string{
		`{"type":"user","uuid":"u1","timestamp":"2026-12-02T10:00:00Z","message":{"role":"user","content":"OLD TURN"}}`,
		`{"type":"assistant","uuid":"a1","timestamp":"2026-12-02T10:00:01Z","message":{"id":"m1","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"OLD CALL"}}]}}`,
		`{"type":"user","uuid":"r1","timestamp":"2026-12-02T10:00:02Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"` + oldResult + `"}]}}`,
		`{"type":"user","uuid":"u2","timestamp":"2026-12-02T10:00:03Z","message":{"role":"user","content":"NEW TURN"}}`,
		`{"type":"assistant","uuid":"a2","timestamp":"2026-12-02T10:00:04Z","message":{"id":"m2","content":[{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"NEW CALL"}}]}}`,
		`{"type":"user","uuid":"r2","timestamp":"2026-12-02T10:00:05Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t2","content":"` + newResult + `"}]}}`,
		`{"type":"assistant","uuid":"a3","timestamp":"2026-12-02T10:00:06Z","message":{"id":"m3","content":[{"type":"text","text":"done"}]}}`,
	})
	turns := writeTranscript(t, []string{
		`{"type":"user","uuid":"u1","timestamp":"2026-12-02T10:00:00Z","message":{"role":"user","content":"` + oldPrompt + `"}}`,
		`{"type":"assistant","uuid":"a1","timestamp":"2026-12-02T10:00:01Z","message":{"id":"m1","content":[{"type":"text","text":"ok"}]}}`,
		`{"type":"user","uuid":"u2","timestamp":"2026-12-02T10:00:02Z","message":{"role":"user","content":"` + newPrompt + `"}}`,
		`{"type":"assistant","uuid":"a2","timestamp":"2026-12-02T10:00:03Z","message":{"id":"m2","content":[{"type":"text","text":"done"}]}}`,
	})
	const budget = 1500 // 6000 chars: room for one long block, not two
	cases := []struct {
		name      string
		path      string
		kept      []string
		gone      []string
		wantNoted bool
	}{
		{"the oldest result goes first", results, []string{"OLD TURN", "OLD CALL", "NEW TURN", newResult}, []string{oldResult}, true},
		{"then the oldest turn", turns, []string{newPrompt}, []string{oldPrompt}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			cut, err := CutForJudge(c.path, "claude", false, budget)
			if err != nil {
				t.Fatal(err)
			}
			if cut.Tokens > budget {
				t.Errorf("tokens = %d, over the budget %d", cut.Tokens, budget)
			}
			for _, s := range c.kept {
				if !strings.Contains(cut.Text, s) {
					t.Errorf("cut lacks %.20q", s)
				}
			}
			for _, s := range c.gone {
				if strings.Contains(cut.Text, s) {
					t.Errorf("cut still holds %.20q", s)
				}
			}
			if got := strings.Contains(cut.Text, droppedResultNote); got != c.wantNoted {
				t.Errorf("dropped note present = %v, want %v", got, c.wantNoted)
			}
		})
	}
}

// piChain links pi entries into one branch, in order, under a session header in cwd C:\repo
func piChain(t *testing.T, entries ...string) string {
	t.Helper()
	lines := []string{`{"type":"session","version":3,"id":"s1","timestamp":"2026-12-02T10:00:00Z","cwd":"C:\\repo"}`}
	parent := "null"
	for i, e := range entries {
		id := fmt.Sprintf("e%d", i)
		lines = append(lines, fmt.Sprintf(`{"id":"%s","parentId":%s,"timestamp":"2026-12-02T10:00:%02dZ",%s}`, id, parent, i+1, e))
		parent = `"` + id + `"`
	}
	return writeTranscript(t, lines)
}

func piMsg(role, rest string) string {
	return `"type":"message","message":{"role":"` + role + `",` + rest + `}`
}

func TestCutForJudgePi(t *testing.T) {
	prompt := piMsg("user", `"content":"why does the parser drop rows"`)
	turn := []string{
		piMsg("assistant", `"content":[{"type":"thinking","thinking":"AGENT THINKING"},{"type":"text","text":"AGENT PROSE"},{"type":"toolCall","id":"t1","name":"bash","arguments":{"command":"grep -c BADROW parser.log"}}]`),
		piMsg("toolResult", `"toolCallId":"t1","toolName":"bash","isError":false,"content":[{"type":"text","text":"BASH RESULT 42"}]`),
		piMsg("assistant", `"content":[{"type":"toolCall","id":"t2","name":"write","arguments":{"path":"C:\\repo\\WRITTEN.go","content":"WRITE CONTENT"}},{"type":"toolCall","id":"t3","name":"edit","arguments":{"path":"C:\\repo\\EDITED.go","edits":[{"oldText":"EDIT OLD","newText":"EDIT NEW"}]}},{"type":"toolCall","id":"t4","name":"subagent","arguments":{"agent":"scout","task":"SUBAGENT TASK"}}]`),
		piMsg("toolResult", `"toolCallId":"t4","toolName":"subagent","isError":true,"content":[{"type":"text","text":"SUBAGENT FAILED"}]`),
	}
	proposal := piMsg("assistant", `"content":[{"type":"text","text":"# Fix the row filter\nJUDGED PROPOSAL"}]`)
	cases := []struct {
		name       string
		entries    []string
		working    bool
		judged     string
		kept, gone []string
	}{
		{
			name:    "keeps turns, calls and results; drops the agent's framing",
			entries: append(append([]string{prompt}, turn...), proposal),
			judged:  "# Fix the row filter\nJUDGED PROPOSAL",
			kept:    []string{"why does the parser drop rows", "grep -c BADROW parser.log", "BASH RESULT 42", "WRITTEN.go", "EDITED.go", `"agent":"scout"`, errorResultHeading + "\nSUBAGENT FAILED"},
			gone:    []string{"AGENT THINKING", "AGENT PROSE", "WRITE CONTENT", "EDIT OLD", "EDIT NEW", "SUBAGENT TASK", "JUDGED PROPOSAL"},
		},
		{
			name: "starts at the last compaction: its summary, then the entries it kept",
			entries: []string{
				piMsg("user", `"content":"BEFORE COMPACTION"`),
				piMsg("user", `"content":[{"type":"text","text":"KEPT PROMPT"}]`),
				`"type":"compaction","summary":"LATEST SUMMARY","firstKeptEntryId":"e1"`,
				piMsg("user", `"content":"AFTER COMPACTION"`),
				proposal,
			},
			judged: "# Fix the row filter\nJUDGED PROPOSAL",
			kept:   []string{compactSummaryHeading + "\nLATEST SUMMARY\n\n" + userHeading + "\nKEPT PROMPT", "AFTER COMPACTION"},
			gone:   []string{"BEFORE COMPACTION"},
		},
		{
			name:    "working: the turn after the latest prompt is left out",
			entries: append(append([]string{prompt, proposal, piMsg("user", `"content":"SECOND PROMPT"`)}, turn...), piMsg("assistant", `"content":[{"type":"text","text":"MID TURN"}]`)),
			working: true,
			judged:  "# Fix the row filter\nJUDGED PROPOSAL",
			kept:    []string{"why does the parser drop rows"},
			gone:    []string{"SECOND PROMPT", "BASH RESULT 42", "MID TURN"},
		},
		{
			name: "working and steered: the turn the steer joined is left out",
			entries: []string{prompt, proposal, piMsg("user", `"content":"SECOND PROMPT"`),
				piMsg("assistant", `"stopReason":"toolUse","content":[{"type":"text","text":"PROGRESS NOTE"},{"type":"toolCall","id":"t5","name":"read","arguments":{"path":"config.json"}}]`),
				piMsg("toolResult", `"toolCallId":"t5","toolName":"read","isError":false,"content":[{"type":"text","text":"CONFIG RESULT"}]`),
				piMsg("user", `"content":[{"type":"text","text":"STEER"}]`),
				piMsg("assistant", `"stopReason":"toolUse","content":[{"type":"toolCall","id":"t6","name":"bash","arguments":{"command":"ls"}}]`),
			},
			working: true,
			judged:  "# Fix the row filter\nJUDGED PROPOSAL",
			kept:    []string{"why does the parser drop rows"},
			gone:    []string{"SECOND PROMPT", "CONFIG RESULT", "STEER"},
		},
		{
			name: "working after an aborted turn: the prompt after it starts the running turn",
			entries: []string{prompt, piMsg("assistant", `"stopReason":"aborted","content":[{"type":"text","text":"# Fix the row filter\nJUDGED PROPOSAL"},{"type":"toolCall","id":"t7","name":"bash","arguments":{"command":"ls"}}]`),
				piMsg("user", `"content":"SECOND PROMPT"`),
				piMsg("assistant", `"stopReason":"toolUse","content":[{"type":"text","text":"MID TURN"},{"type":"toolCall","id":"t8","name":"bash","arguments":{"command":"ls"}}]`),
			},
			working: true,
			judged:  "# Fix the row filter\nJUDGED PROPOSAL",
			kept:    []string{"why does the parser drop rows"},
			gone:    []string{"SECOND PROMPT", "MID TURN"},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			cut, err := CutForJudge(piChain(t, c.entries...), "pi", c.working, judgeBudget)
			if err != nil {
				t.Fatal(err)
			}
			if cut.Judged.Text != c.judged || cut.Judged.Subject != "Fix the row filter" || cut.Judged.Uuid == "" || cut.Judged.Ts == 0 {
				t.Errorf("judged = %+v", cut.Judged)
			}
			if cut.Cwd != `C:\repo` {
				t.Errorf("cwd = %q", cut.Cwd)
			}
			for _, s := range c.kept {
				if !strings.Contains(cut.Text, s) {
					t.Errorf("cut lacks %q:\n%s", s, cut.Text)
				}
			}
			for _, s := range c.gone {
				if strings.Contains(cut.Text, s) {
					t.Errorf("cut holds %q:\n%s", s, cut.Text)
				}
			}
		})
	}
}

func TestCutForJudgePiHasNoFinishedTurn(t *testing.T) {
	path := piChain(t, piMsg("user", `"content":"a prompt"`), piMsg("assistant", `"content":[{"type":"toolCall","id":"t1","name":"bash","arguments":{"command":"ls"}}]`))
	if _, err := CutForJudge(path, "pi", false, judgeBudget); !errors.Is(err, ErrNoFinishedTurn) {
		t.Fatalf("err = %v, want ErrNoFinishedTurn", err)
	}
}
