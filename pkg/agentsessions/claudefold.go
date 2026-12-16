// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentsessions

import (
	"bytes"
	"encoding/json"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentobserve"
)

// foldTailLen is how many already-folded bytes a resumed read takes again, to tell an append from a rewrite.
const foldTailLen = 64

// foldPos is how far a transcript has been folded, and the bytes just before that point.
type foldPos struct {
	offset int64
	tail   []byte
}

// readOn reads what was appended at path since p. resumed is false when nothing was folded yet or the file no
// longer holds p's tail where it was (rewritten or truncated): data is then the whole file.
func (p foldPos) readOn(path string) (data []byte, resumed bool, err error) {
	if p.offset > 0 {
		data, err = readFrom(path, p.offset-int64(len(p.tail)))
		if err != nil {
			return nil, false, err
		}
		if bytes.HasPrefix(data, p.tail) {
			return data[len(p.tail):], true, nil
		}
	}
	data, err = readFrom(path, 0)
	return data, false, err
}

// foldLines calls add with each non-blank line of data and returns p advanced past them. A last line with no
// newline is folded only when it parses: otherwise it is still being written, and the next read takes it whole.
func (p foldPos) foldLines(data []byte, add func(line []byte)) foldPos {
	n := 0
	for n < len(data) {
		line, next := data[n:], len(data)
		if nl := bytes.IndexByte(line, '\n'); nl >= 0 {
			line, next = line[:nl], n+nl+1
		} else if !json.Valid(line) {
			break
		}
		if len(bytes.TrimSpace(line)) > 0 {
			add(line)
		}
		n = next
	}
	tail := append(slices.Clone(p.tail), data[max(0, n-foldTailLen):n]...)
	return foldPos{offset: p.offset + int64(n), tail: tail[max(0, len(tail)-foldTailLen):]}
}

func addClaudeLine(line []byte, add func(rec claudeLine)) {
	var rec claudeLine
	if json.Unmarshal(line, &rec) == nil {
		add(rec)
	}
}

// claudeFold is a claude transcript's derivations folded up to pos. Transcripts only change by append, so a
// transcript that grew is folded on from pos instead of read again whole.
type claudeFold struct {
	pos       foldPos
	session   claudeSessionFold
	tokens    claudeTokenFold
	events    claudeEventsFold
	turns     []Turn
	subagents map[string]subagentFold
}

// clone is a copy a resume can fold on while other readers hold f. The slices are clipped so an append
// reallocates instead of writing into f's arrays; subagents is only read, then replaced (foldSubagents).
func (f *claudeFold) clone() *claudeFold {
	c := *f
	c.tokens = f.tokens.clone()
	c.events.raw = slices.Clip(f.events.raw)
	c.events.cmdByID = maps.Clone(f.events.cmdByID)
	c.turns = slices.Clip(f.turns)
	return &c
}

func (f *claudeFold) add(rec claudeLine) {
	f.session.add(rec)
	if f.session.excluded {
		return
	}
	f.tokens.add(rec)
	f.events.add(rec)
	if text := claudeTypedText(rec); text != "" {
		f.turns = append(f.turns, Turn{Speaker: speakerUser, Text: text, Ts: parseTs(rec.Timestamp)})
	} else if text := claudeReplyText(rec); text != "" {
		f.turns = append(f.turns, Turn{Speaker: speakerAgent, Text: text, Ts: parseTs(rec.Timestamp)})
	}
}

func (f *claudeFold) addLines(lines []string) *claudeFold {
	for _, rec := range parseClaudeLines(lines) {
		f.add(rec)
	}
	return f
}

// deriveClaude folds what was appended to c since prev (the whole file when prev is nil or the file was
// rewritten), and the subagent transcripts that changed.
func deriveClaude(c candidate, prev *claudeFold) (scanDerivation, error) {
	var pos foldPos
	if prev != nil {
		pos = prev.pos
	}
	data, resumed, err := pos.readOn(c.path)
	if err != nil {
		return scanDerivation{}, err
	}
	f := &claudeFold{}
	if resumed {
		f = prev.clone()
	}
	f.pos = f.pos.foldLines(data, func(line []byte) { addClaudeLine(line, f.add) })
	s := f.session.info(c.stem, f.tokens.total())
	if s == nil {
		return scanDerivation{fold: f}, nil
	}
	s.TokensTotal += f.foldSubagents(c.path)
	return scanDerivation{info: s, se: f.events.result(), turns: f.turns, fold: f}, nil
}

// subagentFold is one subagent transcript's tokens, folded up to pos while the file had mtime and size.
type subagentFold struct {
	mtime  time.Time
	size   int64
	pos    foldPos
	tokens claudeTokenFold
}

// foldSubagents sums the transcripts under <session>/subagents (nested ones too), which Usage bills to the
// session, folding on each that changed since f last did. They are read when the parent's transcript is, so a
// running subagent's tokens show once the parent next writes. A file that cannot be read counts nothing.
func (f *claudeFold) foldSubagents(path string) int {
	total := 0
	next := map[string]subagentFold{}
	dir := filepath.Join(strings.TrimSuffix(path, ".jsonl"), claudeSubagentsDir)
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".jsonl") {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		s, ok := f.subagents[p]
		if !ok || s.size != info.Size() || !s.mtime.Equal(info.ModTime()) {
			if s, ok = foldSubagent(p, s, info); !ok {
				return nil
			}
		}
		next[p] = s
		total += s.tokens.total()
		return nil
	})
	f.subagents = next
	return total
}

func foldSubagent(path string, prev subagentFold, info fs.FileInfo) (subagentFold, bool) {
	data, resumed, err := prev.pos.readOn(path)
	if err != nil {
		return subagentFold{}, false
	}
	s := subagentFold{mtime: info.ModTime(), size: info.Size()}
	if resumed {
		s.pos, s.tokens = prev.pos, prev.tokens.clone()
	}
	s.pos = s.pos.foldLines(data, func(line []byte) { addClaudeLine(line, s.tokens.add) })
	return s, true
}

// claudeSessionFold folds the SessionInfo fields a claude transcript's records give.
type claudeSessionFold struct {
	started, excluded bool
	projectPath       string
	branch            string
	model             string
	task, fallback    string
	runAgent          bool
	conductorEffort   string
}

func (s *claudeSessionFold) add(rec claudeLine) {
	if s.excluded {
		return
	}
	if !s.started {
		s.started = true
		// a subagent's transcript; its parent holds the Task prompt and result
		if rec.IsSidechain {
			s.excluded = true
			return
		}
	}
	if agentobserve.IsHeadlessEntrypoint(rec.Entrypoint) {
		s.excluded = true
		return
	}
	if s.projectPath == "" && rec.Cwd != "" {
		s.projectPath = rec.Cwd
	}
	if s.branch == "" && rec.GitBranch != "" {
		s.branch = rec.GitBranch
	}
	if rec.Message.Model != "" {
		s.model = rec.Message.Model // last assistant model wins
	}
	if s.task != "" || rec.Type != "user" {
		return
	}
	raw := stringContent(rec.Message.Content)
	// a prompt sent with an image is recorded as blocks; a meta record's blocks are a skill body claude injected
	if raw == "" && !rec.IsMeta {
		raw = claudePromptText(rec.Message.Content)
	}
	title := sessionTitle(raw)
	switch {
	case title == "":
	case isBareCommand(raw, title):
		if s.fallback == "" {
			s.fallback = title
		}
	default:
		s.task = trimTo(title, maxTaskLen)
		s.runAgent = IsRunPrompt(raw)
		s.conductorEffort = ConductorEffortOf(raw)
	}
}

// info is the session folded so far, nil while it has no task or when it is a subagent's or a headless run's.
func (s *claudeSessionFold) info(id string, tokens int) *SessionInfo {
	task := s.task
	if task == "" {
		task = trimTo(s.fallback, maxTaskLen)
	}
	if s.excluded || task == "" {
		return nil
	}
	out := &SessionInfo{ID: id, TokensTotal: tokens, Branch: s.branch, Model: s.model, Task: task}
	if s.task != "" {
		out.RunAgent, out.ConductorEffort = s.runAgent, s.conductorEffort
	}
	if s.projectPath != "" {
		out.ProjectPath, out.ProjectName = s.projectPath, filepath.Base(s.projectPath)
	}
	return out
}

type messageUsage struct{ total, output int }

// claudeTokenFold sums a transcript's usage the way usagestats does, so Sessions and the Agent rail agree.
type claudeTokenFold struct {
	unkeyed int
	// claude writes one record per content block of a message, each repeating the message's usage
	byMessage map[string]messageUsage
}

func (t *claudeTokenFold) add(rec claudeLine) {
	u := rec.Message.Usage
	if u == nil {
		return
	}
	n := u.InputTokens + u.OutputTokens + u.CacheReadInputTokens + u.CacheCreationInputTokens
	if rec.Message.ID == "" {
		t.unkeyed += n
		return
	}
	if cur, ok := t.byMessage[rec.Message.ID]; !ok || u.OutputTokens > cur.output {
		if t.byMessage == nil {
			t.byMessage = map[string]messageUsage{}
		}
		t.byMessage[rec.Message.ID] = messageUsage{n, u.OutputTokens}
	}
}

func (t claudeTokenFold) total() int {
	n := t.unkeyed
	for _, m := range t.byMessage {
		n += m.total
	}
	return n
}

func (t claudeTokenFold) clone() claudeTokenFold {
	return claudeTokenFold{unkeyed: t.unkeyed, byMessage: maps.Clone(t.byMessage)}
}

// claudeEventsFold folds a claude transcript's lifecycle events.
type claudeEventsFold struct {
	raw                                []SessionEvent
	cmdByID                            map[string]string
	firstTs, lastTs                    int64
	firstUser, shellRun, lastAssistant string
	// the last AskUserQuestion still waits only until its tool_result or any later assistant record:
	// either means the session moved on, whatever event came last
	askPending bool
	askID      string
}

// noteUser applies the session title's unwrapping; a shell run names the session only while no prompt exists
func (e *claudeEventsFold) noteUser(raw string) {
	title := sessionTitle(raw)
	switch {
	case title == "" || e.firstUser != "":
	case shellRunCommand(strings.TrimSpace(raw)) != "":
		if e.shellRun == "" {
			e.shellRun = title
		}
	default:
		e.firstUser = title
	}
}

func (e *claudeEventsFold) add(rec claudeLine) {
	ts := parseTs(rec.Timestamp)
	if ts > 0 {
		if e.firstTs == 0 {
			e.firstTs = ts
		}
		e.lastTs = ts
	}
	switch rec.Type {
	case "assistant":
		e.askPending = false
		var blocks []claudeBlock
		if json.Unmarshal(rec.Message.Content, &blocks) != nil {
			return
		}
		for _, b := range blocks {
			e.addAssistantBlock(b, ts)
		}
	case "user":
		var str string
		if json.Unmarshal(rec.Message.Content, &str) == nil {
			e.noteUser(str)
			return
		}
		var blocks []claudeBlock
		if json.Unmarshal(rec.Message.Content, &blocks) != nil {
			return
		}
		for _, b := range blocks {
			e.addUserBlock(b, ts)
		}
	}
}

func (e *claudeEventsFold) addAssistantBlock(b claudeBlock, ts int64) {
	switch b.Type {
	case "text":
		if strings.TrimSpace(b.Text) != "" {
			e.lastAssistant = b.Text
		}
	case "tool_use":
		cmd := b.Input.Command
		if b.ID != "" {
			if e.cmdByID == nil {
				e.cmdByID = map[string]string{}
			}
			if cmd != "" {
				e.cmdByID[b.ID] = cmd
			} else {
				e.cmdByID[b.ID] = b.Name
			}
		}
		if b.Name == "AskUserQuestion" {
			e.askPending, e.askID = true, b.ID
			e.raw = append(e.raw, SessionEvent{Type: "asked", Ts: ts, Text: askText(b)})
		} else if b.Name == "Bash" && commitRe.MatchString(cmd) {
			e.raw = append(e.raw, SessionEvent{Type: "committed", Ts: ts, Text: commitSubject(cmd)})
		}
	}
}

func (e *claudeEventsFold) addUserBlock(b claudeBlock, ts int64) {
	if b.Type == "text" {
		e.noteUser(b.Text)
	}
	if b.Type == "tool_result" && e.askID != "" && b.ToolUseID == e.askID {
		e.askPending = false
	}
	if b.Type == "tool_result" && b.IsError && b.ToolUseID != "" {
		cmd := e.cmdByID[b.ToolUseID]
		if cmd == "" {
			cmd = "a command"
		}
		e.raw = append(e.raw, SessionEvent{Type: "errored", Ts: ts, Text: "failed: " + clipText(cmd)})
	}
}

func (e *claudeEventsFold) result() sessionEvents {
	firstUser := e.firstUser
	if firstUser == "" {
		firstUser = e.shellRun
	}
	startedText := "started session"
	if firstUser != "" {
		startedText = clipText(firstUser)
	}
	finishedText := "finished"
	if e.lastAssistant != "" {
		finishedText = clipText(e.lastAssistant)
	}
	return assembleEvents(e.raw, e.firstTs, e.lastTs, e.askPending, startedText, finishedText)
}

// readFrom reads a transcript's bytes from offset on. A package var so tests can count reads, measure them and
// fail one.
var readFrom = func(path string, offset int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		return nil, err
	}
	var b bytes.Buffer
	b.Grow(int(max(0, info.Size()-offset)) + bytes.MinRead)
	if _, err := b.ReadFrom(f); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}
