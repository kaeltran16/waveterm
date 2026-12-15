// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentsessions

import (
	"encoding/json"
	"regexp"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/pisession"
)

// HumanPrompt is one message submitted at an agent session's prompt, stamped with the transcript's own time.
type HumanPrompt struct {
	Ts   int64
	Text string
}

type claudeAttachment struct {
	Type        string          `json:"type"`
	CommandMode string          `json:"commandMode"`
	Origin      *claudeOrigin   `json:"origin"`
	Prompt      json.RawMessage `json:"prompt"`
	Plugin      string          `json:"plugin"`
	Content     json.RawMessage `json:"content"`
}

type claudeOrigin struct {
	Kind string `json:"kind"`
	Name string `json:"name"`
}

// arcPlugin is the claude mod Arc sends a session's texts through.
const arcPlugin = "arc"

// HumanPrompts returns the prompts submitted to a claude or pi session, oldest first, the one it was launched
// with included. Claude also writes a user record for tool output and for its own notices (a skill body, a
// slash command, command output, a background task finishing, an interruption, the compaction summary); none
// of those is a prompt. Neither is another agent's message (wsh agents send), which is typed into the session
// like one. Other runtimes, and a file that cannot be read, have none.
func HumanPrompts(path, runtime string) []HumanPrompt {
	switch runtime {
	case "claude":
		return claudeHumanPrompts(readLines(path))
	case "pi":
		file, err := pisession.Read(path)
		if err != nil {
			return nil
		}
		return piHumanPrompts(file)
	}
	return nil
}

func claudeHumanPrompts(lines []string) []HumanPrompt {
	var out []HumanPrompt
	for _, line := range lines {
		// most of a transcript is assistant turns; they cannot be prompts, so they are not decoded
		if !strings.Contains(line, `"type":"user"`) && !strings.Contains(line, `"queued_command"`) {
			continue
		}
		var rec claudeLine
		if json.Unmarshal([]byte(line), &rec) != nil {
			continue
		}
		if text := claudeTypedText(rec); text != "" {
			out = append(out, HumanPrompt{Ts: parseTs(rec.Timestamp), Text: text})
		}
	}
	return out
}

// PromptsAndAnswers is HumanPrompts with the rest of what can be the user's words to a claude or pi session: their
// answers to its ask tool, and the texts Arc handed it through its claude mod, which claude records as the plugin's and
// not a person's. Those hold the user's own presses in the cockpit and lines Arc sends by itself alike, so the caller
// tells them apart.
func PromptsAndAnswers(path, runtime string) []HumanPrompt {
	switch runtime {
	case "claude":
		return claudePromptsAndAnswers(readLines(path))
	case "pi":
		file, err := pisession.Read(path)
		if err != nil {
			return nil
		}
		return piTexts(file, func(e pisession.Entry) string {
			if text := piTypedText(e); text != "" {
				return text
			}
			return piAskAnswer(e)
		})
	}
	return nil
}

func claudePromptsAndAnswers(lines []string) []HumanPrompt {
	var out []HumanPrompt
	for _, line := range lines {
		if !strings.Contains(line, `"type":"user"`) && !strings.Contains(line, `"queued_command"`) && !strings.Contains(line, `"plugin_note"`) {
			continue
		}
		var rec struct {
			claudeLine
			ToolUseResult json.RawMessage `json:"toolUseResult"`
		}
		if json.Unmarshal([]byte(line), &rec) != nil {
			continue
		}
		text := claudePrompt(rec.claudeLine, true)
		if text == "" && !rec.IsSidechain {
			text = claudeAskAnswer(rec.ToolUseResult)
		}
		if text != "" && !agentmsg.IsAgentMessage(text) {
			out = append(out, HumanPrompt{Ts: parseTs(rec.Timestamp), Text: text})
		}
	}
	return out
}

// claudeAskAnswer is the user's answers in an AskUserQuestion result, in the questions' order, "" for any other tool's
// result and for a question they declined.
func claudeAskAnswer(result json.RawMessage) string {
	var r struct {
		Questions []struct {
			Question string `json:"question"`
		} `json:"questions"`
		Answers     map[string]string `json:"answers"`
		Annotations map[string]struct {
			Notes string `json:"notes"`
		} `json:"annotations"`
	}
	if json.Unmarshal(result, &r) != nil {
		return ""
	}
	var parts []string
	for _, q := range r.Questions {
		parts = appendAnswer(parts, r.Answers[q.Question], r.Annotations[q.Question].Notes)
	}
	return strings.Join(parts, ", ")
}

// piAskAnswer is the user's answers in an ask_user_question result, the tool the rpiv-ask-user-question package gives
// pi, "" for any other entry and for a questionnaire they cancelled.
func piAskAnswer(e pisession.Entry) string {
	var m struct {
		ToolName string          `json:"toolName"`
		Details  json.RawMessage `json:"details"`
	}
	if len(e.Message) == 0 || json.Unmarshal(e.Message, &m) != nil || m.ToolName != piAskToolName {
		return ""
	}
	var d struct {
		Answers []struct {
			Answer   string   `json:"answer"`
			Selected []string `json:"selected"`
			Notes    string   `json:"notes"`
		} `json:"answers"`
		Cancelled  bool   `json:"cancelled"`
		GlobalNote string `json:"globalNote"`
	}
	if json.Unmarshal(m.Details, &d) != nil || d.Cancelled {
		return ""
	}
	var parts []string
	for _, a := range d.Answers {
		answer := a.Answer
		if answer == "" {
			answer = strings.Join(a.Selected, ", ")
		}
		parts = appendAnswer(parts, answer, a.Notes)
	}
	parts = appendAnswer(parts, d.GlobalNote, "")
	return strings.Join(parts, ", ")
}

const piAskToolName = "ask_user_question"

// appendAnswer adds one question's answer with the note the user put on it; a question left blank adds nothing.
func appendAnswer(parts []string, answer, notes string) []string {
	switch {
	case answer != "" && notes != "":
		return append(parts, answer+" ("+notes+")")
	case answer != "":
		return append(parts, answer)
	case notes != "":
		return append(parts, notes)
	}
	return parts
}

// LastPromptTs is the transcript time (UnixMilli) of the last prompt a claude or pi session received, typed by a
// person or sent by another agent: the opening of its latest turn. Other runtimes, a file that cannot be read, and
// a session with no prompt give 0.
func LastPromptTs(path, runtime string) int64 {
	switch runtime {
	case "claude":
		lines := readLines(path)
		for i := len(lines) - 1; i >= 0; i-- {
			if !strings.Contains(lines[i], `"type":"user"`) && !strings.Contains(lines[i], `"queued_command"`) {
				continue
			}
			var rec claudeLine
			if json.Unmarshal([]byte(lines[i]), &rec) == nil && claudeReceivedPrompt(rec) != "" {
				return parseTs(rec.Timestamp)
			}
		}
	case "pi":
		file, err := pisession.Read(path)
		if err != nil {
			return 0
		}
		branch, err := file.ActiveBranch()
		if err != nil {
			return 0
		}
		for i := len(branch) - 1; i >= 0; i-- {
			if pisession.UserText(branch[i].Message) != "" {
				return parseTs(branch[i].Timestamp)
			}
		}
	}
	return 0
}

// claudeTypedText is the text a person typed that a record carries, "" when it carries none.
func claudeTypedText(rec claudeLine) string {
	if text := claudeReceivedPrompt(rec); !agentmsg.IsAgentMessage(text) {
		return text
	}
	return ""
}

// claudeReceivedPrompt is the prompt text a record carries, typed by a person or sent by another agent (which is
// typed into the session like one), "" when it carries none.
func claudeReceivedPrompt(rec claudeLine) string {
	return claudePrompt(rec, false)
}

// claudePrompt is claudeReceivedPrompt, with the texts Arc sent through its mod when viaArc.
func claudePrompt(rec claudeLine, viaArc bool) string {
	var raw json.RawMessage
	var origin *claudeOrigin
	switch {
	case rec.IsSidechain:
		return ""
	case rec.Type == "user" && !rec.IsMeta && !rec.IsCompactSummary:
		raw, origin = rec.Message.Content, rec.Origin
	// a message typed while the session is busy reaches the model mid-turn as this attachment, and never as a user record
	case rec.Type == "attachment" && rec.Attachment.Type == "queued_command" && rec.Attachment.CommandMode == "prompt":
		raw, origin = rec.Attachment.Prompt, rec.Attachment.Origin
	// a text the mod joined to a running turn
	case viaArc && rec.Type == "attachment" && rec.Attachment.Type == "plugin_note" && rec.Attachment.Plugin == arcPlugin:
		var notes []string
		if json.Unmarshal(rec.Attachment.Content, &notes) != nil {
			return ""
		}
		return strings.TrimSpace(strings.Join(notes, "\n"))
	default:
		return ""
	}
	if origin != nil && origin.Kind != "human" && !(viaArc && origin.Kind == "plugin" && origin.Name == arcPlugin) {
		return ""
	}
	text := claudePromptText(raw)
	if isClaudeNotice(text) {
		return ""
	}
	// unwrapped, so an agent's message reads as one: a long one is recorded inside the pasted_content tag
	return pastedContentRe.ReplaceAllString(text, "$1")
}

// pastedContentRe is the tag claude code wraps a long typed or pasted message in before recording it. The text
// inside is what was typed, and what a sender of that text (the lead's `dag tell`) matches against. The id is
// hex, not decimal: most real ids carry letters (63b4, be41).
var pastedContentRe = regexp.MustCompile(`(?s)<pasted_content id="[^"]+">\n?(.*?)\n?</pasted_content id="[^"]+">`)

// claudePromptText is a user record's typed text: its string content, or the text blocks of an array holding no
// tool result, which is the harness answering the model rather than anyone typing.
func claudePromptText(raw json.RawMessage) string {
	if s := stringContent(raw); s != "" {
		return s
	}
	var blocks []claudeBlock
	if json.Unmarshal(raw, &blocks) != nil {
		return ""
	}
	var parts []string
	for _, b := range blocks {
		switch b.Type {
		case "tool_result":
			return ""
		case "text":
			if t := strings.TrimSpace(b.Text); t != "" {
				parts = append(parts, t)
			}
		}
	}
	return strings.Join(parts, "\n")
}

// isClaudeNotice reports text claude writes into a user record on its own account, in the shapes
// projectTranscript (frontend/app/view/agents/transcriptprojection.ts) also skips or renders apart.
func isClaudeNotice(text string) bool {
	return strings.HasPrefix(text, caveatOpenTag) ||
		strings.HasPrefix(text, "<bash-input>") ||
		strings.HasPrefix(text, bashStdoutTag) ||
		strings.HasPrefix(text, bashStderrTag) ||
		commandNameRe.MatchString(text) ||
		strings.Contains(text, "<local-command-stdout>") ||
		strings.Contains(text, "<task-notification>") ||
		strings.HasPrefix(text, "[Request interrupted by user")
}

func piHumanPrompts(file *pisession.File) []HumanPrompt {
	return piTexts(file, piTypedText)
}

// piTexts is what textOf finds in each entry of the session's active branch, oldest first.
func piTexts(file *pisession.File, textOf func(pisession.Entry) string) []HumanPrompt {
	branch, err := file.ActiveBranch()
	if err != nil {
		return nil
	}
	var out []HumanPrompt
	for _, e := range branch {
		if text := textOf(e); text != "" {
			out = append(out, HumanPrompt{Ts: parseTs(e.Timestamp), Text: text})
		}
	}
	return out
}

// piTypedText is the text a person typed that a pi entry carries, "" when it carries none.
func piTypedText(e pisession.Entry) string {
	if text := pisession.UserText(e.Message); !agentmsg.IsAgentMessage(text) {
		return text
	}
	return ""
}
