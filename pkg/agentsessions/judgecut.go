// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentsessions

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// JudgedMessage is the agent message /judge checks.
type JudgedMessage struct {
	Uuid, Text, Subject string
	Ts                  int64
}

// JudgeCut is an agent's transcript cut down to what the judge reads first, and the message it judges.
type JudgeCut struct {
	Text   string // the cut as the judge reads it
	Tokens int    // len(Text)/4
	Cwd    string // the agent's working directory at the judged message
	Judged JudgedMessage
}

// ErrNoFinishedTurn: the session has no finished agent message to judge.
var ErrNoFinishedTurn = errors.New("the agent has no finished message to judge yet")

const (
	compactSummaryHeading = "## The agent's summary of the session before this point"
	userHeading           = "## User"
	callHeading           = "### Call"
	resultHeading         = "### Result"
	errorResultHeading    = "### Result (error)"
	droppedResultNote     = "### Result dropped for length"
	droppedTurnsNote      = "(earlier turns dropped for length)"
	cutSeparator          = "\n\n"
	charsPerToken         = 4
	maxSubjectLen         = 60
	askToolName           = "AskUserQuestion"
	compactBoundary       = "compact_boundary"
)

// the agent's own framing in a call's input: the judge forms its view from what the agent saw, not what it wrote.
// claude's tools are capitalized, pi's lowercase (edit, write, subagent)
var (
	pathOnlyTools  = map[string]bool{"Write": true, "Edit": true, "MultiEdit": true, "NotebookEdit": true, "write": true, "edit": true}
	pathInputKeys  = []string{"file_path", "notebook_path", "path"}
	droppedInputBy = map[string]string{"Agent": "prompt", "Task": "prompt", "TodoWrite": "todos", "subagent": "task"}
)

var (
	headingRe = regexp.MustCompile(`^\s{0,3}#{1,6}\s+(.*?)[\s#]*$`)
	fenceRe   = regexp.MustCompile("^\\s{0,3}(```|~~~)")
	// a lowercase letter after the stop marks an abbreviation ("e.g. the"), not a sentence's end
	sentenceEndRe = regexp.MustCompile(`[.!?](\s+[^a-z\s]|$)`)
)

// judgeLine is a transcript line with the fields only the cut reads.
type judgeLine struct {
	claudeLine
	Uuid    string `json:"uuid"`
	Subtype string `json:"subtype"`
}

type judgeBlock struct {
	Type    string          `json:"type"`
	Name    string          `json:"name"`
	Input   json.RawMessage `json:"input"`
	Content json.RawMessage `json:"content"`
	IsError bool            `json:"is_error"`
}

// cutItem is one entry of the cut; turn counts the user prompts before it, so a turn is dropped whole.
type cutItem struct {
	text   string
	result bool
	turn   int
}

// CutForJudge reads the claude or pi transcript at path. working: the agent is mid-turn, so the running turn, from
// the prompt that opened it (not a message steered into it), is left out of the cut and the judged message. The cut
// is kept within budgetTokens.
func CutForJudge(path, runtime string, working bool, budgetTokens int) (JudgeCut, error) {
	switch runtime {
	case "claude":
		return claudeCutForJudge(path, working, budgetTokens)
	case "pi":
		return piCutForJudge(path, working, budgetTokens)
	}
	return JudgeCut{}, fmt.Errorf("no transcript cut for %q sessions", runtime)
}

func claudeCutForJudge(path string, working bool, budgetTokens int) (JudgeCut, error) {
	recs := mainChainLines(readLines(path))
	if working {
		recs = recs[:max(turnStartIndex(recs), 0)]
	}
	end, judged, ok := judgedMessage(recs)
	if !ok {
		return JudgeCut{}, ErrNoFinishedTurn
	}
	text := fitBudget(cutItems(recs[compactionStart(recs[:end]):end]), budgetTokens)
	return JudgeCut{Text: text, Tokens: len(text) / charsPerToken, Cwd: cwdAt(recs, end), Judged: judged}, nil
}

// mainChainLines parses a transcript's lines, leaving out subagent records: their results return via the Task result.
func mainChainLines(lines []string) []judgeLine {
	recs := make([]judgeLine, 0, len(lines))
	for _, line := range lines {
		var rec judgeLine
		if json.Unmarshal([]byte(line), &rec) != nil || rec.IsSidechain {
			continue
		}
		recs = append(recs, rec)
	}
	return recs
}

// turnStartIndex is the index of the prompt that opened the latest turn, -1 when none did. A message typed mid-turn
// is a queued-command attachment, which joins the running turn rather than opening one.
func turnStartIndex(recs []judgeLine) int {
	for i := len(recs) - 1; i >= 0; i-- {
		if recs[i].Type == "user" && claudeReceivedPrompt(recs[i].claudeLine) != "" {
			return i
		}
	}
	return -1
}

// judgedMessage finds the agent message that ended the last turn: its text, or the question it asked. end is the
// index of its first record, where the cut stops.
func judgedMessage(recs []judgeLine) (end int, msg JudgedMessage, ok bool) {
	for i := len(recs) - 1; i >= 0; i-- {
		rec := recs[i]
		if rec.Type != "assistant" || rec.Message.Model == claudeSyntheticModel {
			continue
		}
		text, start := askedQuestion(rec), i
		if text == "" {
			text, start = replyText(recs, i)
		}
		if text == "" {
			continue
		}
		return start, JudgedMessage{Uuid: rec.Uuid, Text: text, Subject: judgedSubject(text), Ts: parseTs(rec.Timestamp)}, true
	}
	return 0, JudgedMessage{}, false
}

// replyText is the text of the message whose last text record is recs[i], joined across its records, and the
// index of its first record. Claude writes one record per content block, all sharing the message id.
func replyText(recs []judgeLine, i int) (string, int) {
	text := claudeReplyText(recs[i].claudeLine)
	if text == "" {
		return "", i
	}
	parts, start, id := []string{text}, i, recs[i].Message.ID
	for id != "" && start > 0 && recs[start-1].Type == "assistant" && recs[start-1].Message.ID == id {
		start--
		if t := claudeReplyText(recs[start].claudeLine); t != "" {
			parts = append([]string{t}, parts...)
		}
	}
	return strings.Join(parts, "\n"), start
}

// askedQuestion is an AskUserQuestion call's questions, each with its options, "" when the record holds none.
func askedQuestion(rec judgeLine) string {
	var blocks []judgeBlock
	if json.Unmarshal(rec.Message.Content, &blocks) != nil {
		return ""
	}
	for _, b := range blocks {
		if b.Type != "tool_use" || b.Name != askToolName {
			continue
		}
		var in struct {
			Questions []struct {
				Question string `json:"question"`
				Options  []struct {
					Label       string `json:"label"`
					Description string `json:"description"`
				} `json:"options"`
			} `json:"questions"`
		}
		if json.Unmarshal(b.Input, &in) != nil {
			return ""
		}
		var qs []string
		for _, q := range in.Questions {
			lines := []string{q.Question}
			for _, o := range q.Options {
				if o.Description == "" {
					lines = append(lines, "- "+o.Label)
				} else {
					lines = append(lines, "- "+o.Label+": "+o.Description)
				}
			}
			qs = append(qs, strings.Join(lines, "\n"))
		}
		return strings.TrimSpace(strings.Join(qs, "\n\n"))
	}
	return ""
}

// judgedSubject names the judged message: its first markdown heading, else its first sentence.
// fenced code is neither: a shell comment there reads as a heading.
func judgedSubject(text string) string {
	first, fence := "", ""
	for _, line := range strings.Split(text, "\n") {
		if m := fenceRe.FindStringSubmatch(line); m != nil && (fence == "" || m[1] == fence) {
			if fence == "" {
				fence = m[1]
			} else {
				fence = ""
			}
			continue
		}
		if fence != "" {
			continue
		}
		if m := headingRe.FindStringSubmatch(line); m != nil && m[1] != "" {
			return trimTo(m[1], maxSubjectLen)
		}
		if first == "" {
			first = strings.TrimSpace(line)
		}
	}
	if loc := sentenceEndRe.FindStringIndex(first); loc != nil {
		first = first[:loc[0]+1]
	}
	return trimTo(first, maxSubjectLen)
}

// compactionStart is the index of the last compaction's boundary or summary, 0 when the session has none.
func compactionStart(recs []judgeLine) int {
	for i := len(recs) - 1; i >= 0; i-- {
		if recs[i].IsCompactSummary || (recs[i].Type == "system" && recs[i].Subtype == compactBoundary) {
			return i
		}
	}
	return 0
}

func cwdAt(recs []judgeLine, end int) string {
	for i := min(end, len(recs)-1); i >= 0; i-- {
		if recs[i].Cwd != "" {
			return recs[i].Cwd
		}
	}
	return ""
}

// cutItems keeps the user's turns, the agent's tool calls and their results; the agent's prose, thinking and
// injected (isMeta) records go.
func cutItems(recs []judgeLine) []cutItem {
	var items []cutItem
	turn := 0
	for _, rec := range recs {
		switch {
		case rec.IsCompactSummary:
			items = append(items, cutItem{text: compactSummaryHeading + "\n" + textBlocks(rec.Message.Content), turn: turn})
		case rec.Type == "assistant":
			items = append(items, callItems(rec, turn)...)
		case rec.IsMeta:
		default:
			if prompt := claudeReceivedPrompt(rec.claudeLine); prompt != "" {
				turn++
				items = append(items, cutItem{text: userHeading + "\n" + prompt, turn: turn})
			} else if rec.Type == "user" {
				items = append(items, resultItems(rec, turn)...)
			}
		}
	}
	return items
}

func callItems(rec judgeLine, turn int) []cutItem {
	var blocks []judgeBlock
	if json.Unmarshal(rec.Message.Content, &blocks) != nil {
		return nil
	}
	var items []cutItem
	for _, b := range blocks {
		if b.Type != "tool_use" {
			continue
		}
		text := callHeading + " " + b.Name
		if in := callInput(b.Name, b.Input); in != "" {
			text += " " + in
		}
		items = append(items, cutItem{text: text, turn: turn})
	}
	return items
}

func resultItems(rec judgeLine, turn int) []cutItem {
	var blocks []judgeBlock
	if json.Unmarshal(rec.Message.Content, &blocks) != nil {
		return nil
	}
	var items []cutItem
	for _, b := range blocks {
		if b.Type != "tool_result" {
			continue
		}
		heading := resultHeading
		if b.IsError {
			heading = errorResultHeading
		}
		items = append(items, cutItem{text: heading + "\n" + textBlocks(b.Content), result: true, turn: turn})
	}
	return items
}

// callInput is a call's input as JSON, less the agent's own framing: an edit's content (its path stays), a
// subagent's prompt, the todo items, and a question's options (the question stays).
func callInput(name string, raw json.RawMessage) string {
	var in map[string]json.RawMessage
	if json.Unmarshal(raw, &in) != nil {
		return strings.TrimSpace(string(raw))
	}
	switch {
	case pathOnlyTools[name]:
		kept := map[string]json.RawMessage{}
		for _, k := range pathInputKeys {
			if v, ok := in[k]; ok {
				kept[k] = v
			}
		}
		in = kept
	case name == askToolName:
		var qs struct {
			Questions []struct {
				Question string `json:"question"`
			} `json:"questions"`
		}
		_ = json.Unmarshal(raw, &qs)
		var texts []string
		for _, q := range qs.Questions {
			texts = append(texts, q.Question)
		}
		in = map[string]json.RawMessage{"questions": compactJSON(texts)}
	default:
		delete(in, droppedInputBy[name])
	}
	if len(in) == 0 {
		return ""
	}
	return string(compactJSON(in))
}

// compactJSON marshals v without escaping <, > and &, which commands and paths are full of.
func compactJSON(v any) json.RawMessage {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return bytes.TrimSpace(buf.Bytes())
}

// fitBudget joins the items within budgetTokens: the oldest results give way to a one-line note first, so the
// newest measurements stay whole; then the oldest turns go, and within the last turn its oldest items.
func fitBudget(items []cutItem, budgetTokens int) string {
	maxChars := budgetTokens * charsPerToken
	size := 0
	for _, it := range items {
		size += len(it.text) + len(cutSeparator)
	}
	for i := range items {
		if size <= maxChars {
			break
		}
		if items[i].result && len(items[i].text) > len(droppedResultNote) {
			size -= len(items[i].text) - len(droppedResultNote)
			items[i].text = droppedResultNote
		}
	}
	droppedTurns := false
	if size > maxChars {
		size += len(droppedTurnsNote) + len(cutSeparator)
	}
	for size > maxChars && len(items) > 0 {
		n := 1
		for n < len(items) && items[n].turn == items[0].turn {
			n++
		}
		if n == len(items) {
			n = 1 // the newest turn alone is over: keep what it can of its newest items
		}
		for _, it := range items[:n] {
			size -= len(it.text) + len(cutSeparator)
		}
		items, droppedTurns = items[n:], true
	}
	texts := make([]string, 0, len(items)+1)
	if droppedTurns {
		texts = append(texts, droppedTurnsNote)
	}
	for _, it := range items {
		texts = append(texts, it.text)
	}
	return strings.Join(texts, cutSeparator)
}
