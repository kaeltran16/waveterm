// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentsessions

import (
	"encoding/json"
	"regexp"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/pisession"
)

// LastAnswer returns the last thing a claude or pi session said, in full, and its transcript time (UnixMilli).
// A subagent's turns and a turn that only called tools are not answers. Other runtimes, a file that cannot be
// read, and a session that has not answered yet give "", 0.
func LastAnswer(path, runtime string) (text string, ts int64) {
	switch runtime {
	case "claude":
		return claudeLastAnswer(readLines(path))
	case "pi":
		file, err := pisession.Read(path)
		if err != nil {
			return "", 0
		}
		return piLastAnswer(file)
	}
	return "", 0
}

// LastAnswerEnded returns the time of a claude or pi session's last answer, as LastAnswer finds it, and whether it
// ended its turn: no tool call came in or after it. A line said before a tool call is an answer, but the turn's own
// answer is still to come. A session with no answer gives 0, false.
func LastAnswerEnded(path, runtime string) (ts int64, ended bool) {
	switch runtime {
	case "claude":
		return claudeLastAnswerEnded(readLines(path))
	case "pi":
		file, err := pisession.Read(path)
		if err != nil {
			return 0, false
		}
		return piLastAnswerEnded(file)
	}
	return 0, false
}

// claudeSyntheticModel is the model claude records on a message it made itself (an API error), not one it ran.
const claudeSyntheticModel = "<synthetic>"

// LastClaudeModel is the model of a claude transcript's last main-chain assistant message, "" when it has none.
func LastClaudeModel(path string) string {
	lines := readLines(path)
	for i := len(lines) - 1; i >= 0; i-- {
		if !strings.Contains(lines[i], `"type":"assistant"`) {
			continue
		}
		var rec claudeLine
		if json.Unmarshal([]byte(lines[i]), &rec) != nil || rec.Type != "assistant" || rec.IsSidechain {
			continue
		}
		if m := rec.Message.Model; m != "" && m != claudeSyntheticModel {
			return m
		}
	}
	return ""
}

func claudeLastAnswer(lines []string) (string, int64) {
	for i := len(lines) - 1; i >= 0; i-- {
		if !strings.Contains(lines[i], `"type":"assistant"`) {
			continue
		}
		var rec claudeLine
		if json.Unmarshal([]byte(lines[i]), &rec) != nil {
			continue
		}
		if text := claudeReplyText(rec); text != "" {
			return text, parseTs(rec.Timestamp)
		}
	}
	return "", 0
}

// claudeReplyText is the text the session itself said in a record: the text blocks of a main-chain assistant
// message. Thinking and tool calls are not text blocks, and a subagent's message is a sidechain.
func claudeReplyText(rec claudeLine) string {
	if rec.Type != "assistant" || rec.IsSidechain {
		return ""
	}
	return textBlocks(rec.Message.Content)
}

// claudeLastAnswerEnded reads claude's records, one per content block, so a tool call is its own record.
func claudeLastAnswerEnded(lines []string) (int64, bool) {
	called := false
	for i := len(lines) - 1; i >= 0; i-- {
		if !strings.Contains(lines[i], `"type":"assistant"`) {
			continue
		}
		var rec claudeLine
		if json.Unmarshal([]byte(lines[i]), &rec) != nil || rec.Type != "assistant" || rec.IsSidechain {
			continue
		}
		called = called || hasBlock(rec.Message.Content, "tool_use")
		if textBlocks(rec.Message.Content) != "" {
			return parseTs(rec.Timestamp), !called
		}
	}
	return 0, false
}

func piLastAnswerEnded(file *pisession.File) (int64, bool) {
	branch, err := file.ActiveBranch()
	if err != nil {
		return 0, false
	}
	called := false
	for i := len(branch) - 1; i >= 0; i-- {
		var m struct {
			Role       string          `json:"role"`
			Content    json.RawMessage `json:"content"`
			StopReason string          `json:"stopReason"`
		}
		if len(branch[i].Message) == 0 || json.Unmarshal(branch[i].Message, &m) != nil || m.Role != "assistant" {
			continue
		}
		called = called || m.StopReason == piStopToolUse
		if textBlocks(m.Content) != "" {
			return parseTs(branch[i].Timestamp), !called
		}
	}
	return 0, false
}

// hasBlock reports whether a message's content holds a block of the type.
func hasBlock(raw json.RawMessage, blockType string) bool {
	var blocks []struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return false
	}
	for _, b := range blocks {
		if b.Type == blockType {
			return true
		}
	}
	return false
}

func piLastAnswer(file *pisession.File) (string, int64) {
	branch, err := file.ActiveBranch()
	if err != nil {
		return "", 0
	}
	for i := len(branch) - 1; i >= 0; i-- {
		if text := piReplyText(branch[i]); text != "" {
			return text, parseTs(branch[i].Timestamp)
		}
	}
	return "", 0
}

// piReplyText is the text blocks of a pi assistant message, "" for any other entry.
func piReplyText(e pisession.Entry) string {
	var m struct {
		Role    string          `json:"role"`
		Content json.RawMessage `json:"content"`
	}
	if len(e.Message) == 0 || json.Unmarshal(e.Message, &m) != nil || m.Role != "assistant" {
		return ""
	}
	return textBlocks(m.Content)
}

// maxErrorText bounds a provider error carried into a one-line reason; a provider can answer with a whole page.
const maxErrorText = 300

// refusedRe is an HTTP status that says the account may not use the route (unauthorized, forbidden). Unlike a
// 429 or a 5xx it does not pass with time, so the same route refuses every retry.
var refusedRe = regexp.MustCompile(`^(401|403)\b`)

// Failure is the provider error a session's last turn ended on. Model is the provider-qualified model that
// refused it, as a run route names it, when the transcript says (pi); "" otherwise.
type Failure struct {
	Text  string
	Model string
}

// Refused reports a failure no retry on the same route can pass.
func (f Failure) Refused() bool {
	return refusedRe.MatchString(f.Text)
}

// LastError returns the provider error a claude or pi session's last assistant message is, or a zero Failure when
// that message is not an error. A dead route or a spent plan leaves the session idle at its prompt, and its
// transcript is the only thing that says why. An error the session recovered from is followed by a real message,
// so it is not reported. Other runtimes and a file that cannot be read give a zero Failure.
func LastError(path, runtime string) Failure {
	switch runtime {
	case "claude":
		return claudeLastError(readLines(path))
	case "pi":
		file, err := pisession.Read(path)
		if err != nil {
			return Failure{}
		}
		return piLastError(file)
	}
	return Failure{}
}

func claudeLastError(lines []string) Failure {
	for i := len(lines) - 1; i >= 0; i-- {
		if !strings.Contains(lines[i], `"type":"assistant"`) {
			continue
		}
		var rec struct {
			Type              string `json:"type"`
			IsSidechain       bool   `json:"isSidechain"`
			IsApiErrorMessage bool   `json:"isApiErrorMessage"`
			Message           struct {
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal([]byte(lines[i]), &rec) != nil || rec.Type != "assistant" || rec.IsSidechain {
			continue
		}
		if !rec.IsApiErrorMessage {
			return Failure{}
		}
		return Failure{Text: errorText(textBlocks(rec.Message.Content))}
	}
	return Failure{}
}

func piLastError(file *pisession.File) Failure {
	branch, err := file.ActiveBranch()
	if err != nil {
		return Failure{}
	}
	for i := len(branch) - 1; i >= 0; i-- {
		var m struct {
			Role         string `json:"role"`
			StopReason   string `json:"stopReason"`
			ErrorMessage string `json:"errorMessage"`
			Provider     string `json:"provider"`
			Model        string `json:"model"`
		}
		if len(branch[i].Message) == 0 || json.Unmarshal(branch[i].Message, &m) != nil || m.Role != "assistant" {
			continue
		}
		if m.StopReason != "error" {
			return Failure{}
		}
		f := Failure{Text: errorText(m.ErrorMessage)}
		if m.Provider != "" && m.Model != "" {
			f.Model = m.Provider + "/" + m.Model
		}
		return f
	}
	return Failure{}
}

func errorText(s string) string {
	return trimTo(wsRe.ReplaceAllString(s, " "), maxErrorText)
}

// textBlocks is a message's text: its string content, or its non-blank text blocks joined with newlines.
func textBlocks(raw json.RawMessage) string {
	if s := stringContent(raw); s != "" {
		return s
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return ""
	}
	var parts []string
	for _, b := range blocks {
		if t := strings.TrimSpace(b.Text); b.Type == "text" && t != "" {
			parts = append(parts, t)
		}
	}
	return strings.Join(parts, "\n")
}
