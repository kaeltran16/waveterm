// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"unicode"

	"github.com/fsnotify/fsnotify"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const defaultTranscriptTailLines = 200

// tailBlockSize is how far back each step of the bounded tail read goes
const tailBlockSize = 64 * 1024

// openTranscript opens the JSONL transcript at path for reading, refusing an empty path or a directory.
func openTranscript(path string) (*os.File, int64, error) {
	if path == "" {
		return nil, 0, fmt.Errorf("transcript path is required")
	}
	info, err := os.Stat(path)
	if err != nil {
		return nil, 0, fmt.Errorf("stat transcript: %w", err)
	}
	if info.IsDir() {
		return nil, 0, fmt.Errorf("transcript path is a directory: %s", path)
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, 0, fmt.Errorf("read transcript: %w", err)
	}
	return f, info.Size(), nil
}

// keptAttachments are the attachment types a reader of a transcript answer uses; every other one is dropped
var keptAttachments = map[string]bool{
	// the only trace of a message or a task notification that reached the agent mid-turn
	"queued_command": true,
	// a text the arc mod joined to the turn
	"plugin_note": true,
	// a SessionStart hook's result can be the first record with a timestamp, minutes before the first prompt, and
	// the session diff starts from it (agentsessionstart.ts)
	"hook_success":            true,
	"hook_cancelled":          true,
	"hook_non_blocking_error": true,
}

// what every api-request* and attachment record holds. JSON quoted in a string never matches attachmentMark: its
// quotes are escaped
var (
	apiRequestMark = []byte(`"api-request`)
	attachmentMark = []byte(`"attachment"`)
)

const jsonSpace = " \t\r\n"

// plainString reads the JSON string b starts with and returns what follows it. A string with an escape, or one
// that does not end, is not read.
func plainString(b []byte) (str, rest []byte, ok bool) {
	if len(b) == 0 || b[0] != '"' {
		return nil, nil, false
	}
	end := bytes.IndexByte(b[1:], '"') + 1
	if end == 0 || bytes.IndexByte(b[1:end], '\\') >= 0 {
		return nil, nil, false
	}
	return b[1:end], b[end+1:], true
}

// plainKey reads the next key of an object and returns the line from its value on. lead is the '{' or ',' before
// the key.
func plainKey(b []byte, lead byte) (key, value []byte, ok bool) {
	b = bytes.TrimLeft(b, jsonSpace)
	if len(b) == 0 || b[0] != lead {
		return nil, nil, false
	}
	key, rest, ok := plainString(bytes.TrimLeft(b[1:], jsonSpace))
	rest = bytes.TrimLeft(rest, jsonSpace)
	if !ok || len(rest) == 0 || rest[0] != ':' {
		return nil, nil, false
	}
	return key, bytes.TrimLeft(rest[1:], jsonSpace), true
}

// skipScalar returns what follows the string, number or literal b starts with. An object or an array is not
// skipped: it can run to MBs.
func skipScalar(b []byte) (rest []byte, ok bool) {
	if len(b) == 0 || b[0] == '{' || b[0] == '[' {
		return nil, false
	}
	if b[0] == '"' {
		_, rest, ok = plainString(b)
		return rest, ok
	}
	end := bytes.IndexByte(b, ',')
	if end < 0 || !json.Valid(b[:end]) {
		return nil, false
	}
	return b[end:], true
}

// keepsFromStart walks a record's top-level keys from the front to the first that decides whether it is kept, so
// a record of MBs costs its first bytes. It leaves a record of any other shape undecided.
func keepsFromStart(line []byte) (keep, decided bool) {
	rest, lead := line, byte('{')
	for {
		key, value, ok := plainKey(rest, lead)
		if !ok {
			return false, false
		}
		switch string(key) {
		case "type":
			if bytes.HasPrefix(value, apiRequestMark) {
				return false, true
			}
			typ, _, ok := plainString(value)
			return true, ok && string(typ) != "attachment"
		case "attachment":
			key, value, ok := plainKey(value, '{')
			if !ok || string(key) != "type" {
				return false, false
			}
			typ, _, ok := plainString(value)
			return false, ok && !keptAttachments[string(typ)]
		}
		if rest, ok = skipScalar(value); !ok {
			return false, false
		}
		lead = ','
	}
}

// keepsRecord reports whether a Claude Code record is one a reader uses: not an api-request* copy of a request,
// nor an attachment outside keptAttachments. A record its start does not decide is searched for their marks, and
// only one that has a mark is parsed. One that does not parse is kept.
func keepsRecord(line []byte) bool {
	if keep, decided := keepsFromStart(line); decided {
		return keep
	}
	if !bytes.Contains(line, apiRequestMark) && !bytes.Contains(line, attachmentMark) {
		return true
	}
	var rec struct {
		Type       string `json:"type"`
		Attachment struct {
			Type string `json:"type"`
		} `json:"attachment"`
	}
	if json.Unmarshal(line, &rec) != nil {
		return true
	}
	if rec.Type == "attachment" {
		return keptAttachments[rec.Attachment.Type]
	}
	return !strings.HasPrefix(rec.Type, "api-request")
}

// keepsLine is the one rule for which lines of the file at path an answer holds and a window counts. Records are
// dropped from a .jsonl alone: a shell task's output is read here too, and its peek shows the file as written.
func keepsLine(path string, line []byte) bool {
	if len(bytes.TrimSpace(line)) == 0 {
		return false
	}
	return !strings.EqualFold(filepath.Ext(path), ".jsonl") || keepsRecord(line)
}

// keptLines splits data, read from the file at path, on newlines and returns the lines keepsLine keeps,
// as parts of data.
func keptLines(path string, data []byte) [][]byte {
	var lines [][]byte
	for ln := range bytes.SplitSeq(data, []byte{'\n'}) {
		if keepsLine(path, ln) {
			lines = append(lines, ln)
		}
	}
	return lines
}

// lineStrings copies lines out of the block they were read in. No lines stay a nil slice.
func lineStrings(lines [][]byte) []string {
	var strs []string
	for _, ln := range lines {
		strs = append(strs, string(ln))
	}
	return strs
}

// readTranscriptLines returns all kept lines of the JSONL transcript at path, reading it whole: only
// Pi's full-history read needs every line.
func readTranscriptLines(path string) ([]string, error) {
	f, _, err := openTranscript(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(f)
	if err != nil {
		return nil, fmt.Errorf("read transcript: %w", err)
	}
	return lineStrings(keptLines(path, data)), nil
}

// readTail reads back from the end of the first size bytes of f in doubling blocks until it holds n
// kept lines that start on a line boundary, or the whole file. It returns that boundary and every kept line
// from it on, so a tail read costs the tail, not the file: subagent transcripts reach tens of MB. An
// unterminated last line counts, as in keptLines.
func readTail(f *os.File, size int64, n int) (int64, [][]byte, error) {
	var kept [][]byte
	// the end of a line whose start is in an earlier block
	var cut []byte
	pos := size
	for block := int64(tailBlockSize); pos > 0; block *= 2 {
		step := min(block, pos)
		pos -= step
		data := make([]byte, step+int64(len(cut)))
		if _, err := f.ReadAt(data[:step], pos); err != nil {
			return 0, nil, fmt.Errorf("read transcript: %w", err)
		}
		copy(data[step:], cut)
		start := 0
		if pos > 0 {
			start = bytes.IndexByte(data, '\n') + 1
			if start == 0 {
				cut = data
				continue
			}
			cut = data[:start-1]
		}
		kept = append(keptLines(f.Name(), data[start:]), kept...)
		if len(kept) >= n {
			return pos + int64(start), kept, nil
		}
	}
	return 0, kept, nil
}

// transcriptTailOffset is the line boundary readTail finds for the transcript at path as it is now.
func transcriptTailOffset(path string, n int) (int64, error) {
	f, size, err := openTranscript(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	off, _, err := readTail(f, size, n)
	return off, err
}

// readTranscriptLastLines returns the last n (> 0) kept lines of the transcript at path.
func readTranscriptLastLines(path string, n int) ([]string, error) {
	f, size, err := openTranscript(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	_, lines, err := readTail(f, size, n)
	if err != nil {
		return nil, err
	}
	return lineStrings(lines[max(0, len(lines)-n):]), nil
}

// gitBashPath turns the Git Bash path forms an agent's shell writes to (/tmp/..., /c/...) into Windows
// paths, given the directory Git Bash mounts as /tmp. Any other path is returned unchanged.
func gitBashPath(path, tempDir string) string {
	native := func(rest string) string { return strings.ReplaceAll(rest, "/", `\`) }
	if path == "/tmp" || strings.HasPrefix(path, "/tmp/") {
		return tempDir + native(path[len("/tmp"):])
	}
	if len(path) >= 2 && path[0] == '/' && unicode.IsLetter(rune(path[1])) && (len(path) == 2 || path[2] == '/') {
		return strings.ToUpper(path[1:2]) + `:\` + native(strings.TrimPrefix(path[2:], "/"))
	}
	return path
}

// agents redirect a shell task's output to the temp dir by variable ("$TEMP/dev.log"); each names it
var tempVarPrefix = regexp.MustCompile(`^\$\{?(?:TEMP|TMP|TMPDIR)\}?([/\\]|$)`)

// tempVarPath swaps a leading temp-dir variable for tempDir. Any other path is returned unchanged.
func tempVarPath(path, tempDir string) string {
	loc := tempVarPrefix.FindStringSubmatchIndex(path)
	if loc == nil {
		return path
	}
	return filepath.Join(tempDir, path[loc[2]:])
}

// nativeReadPath resolves a ~, a leading temp-dir variable and, on Windows, a Git Bash form: a shell task's
// output can be a file the agent redirected to from Git Bash
func nativeReadPath(path string) string {
	if strings.HasPrefix(path, "$") {
		return tempVarPath(path, os.TempDir())
	}
	if strings.HasPrefix(path, "~") {
		return wavebase.ExpandHomeDirSafe(path)
	}
	if runtime.GOOS == "windows" {
		return gitBashPath(path, os.TempDir())
	}
	return path
}

// readTranscriptTail returns the last maxLines kept lines of the transcript at path.
// maxLines == 0 keeps the default tail size; a negative maxLines returns every line (the
// full-history read Pi alone requests — its parent-linked active branch can't be reconstructed
// from a bounded tail).
func readTranscriptTail(path string, maxLines int) ([]string, error) {
	if maxLines < 0 {
		return readTranscriptLines(path)
	}
	if maxLines == 0 {
		maxLines = defaultTranscriptTailLines
	}
	return readTranscriptLastLines(path, maxLines)
}

// readTranscriptHead returns the first maxLines kept lines of the transcript at path. Codex's
// cwd lives only on the first-line session_meta record, so the head read resolves cwd for Codex
// sessions too long to fit the tail (see docs/deferred.md, Files surface).
func readTranscriptHead(path string, maxLines int) ([]string, error) {
	f, _, err := openTranscript(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if maxLines <= 0 {
		maxLines = defaultTranscriptTailLines
	}
	// a Reader, not a Scanner: a transcript line can run to MBs, past any Scanner buffer
	r := bufio.NewReaderSize(f, tailBlockSize)
	var lines []string
	for len(lines) < maxLines {
		ln, err := r.ReadBytes('\n')
		if trimmed := bytes.TrimSuffix(ln, []byte{'\n'}); keepsLine(path, trimmed) {
			lines = append(lines, string(trimmed))
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("read transcript: %w", err)
		}
	}
	return lines, nil
}

// imagePayloads are the two places a claude transcript line keeps an image: an image block's source, and the
// copy of a tool result under toolUseResult.
var imagePayloads = []struct{ object, payload, mime string }{
	{`"source":{`, `"data":"`, `"media_type":"image/`},
	{`"file":{`, `"base64":"`, `"type":"image/`},
}

// omitImageData empties the base64 image payloads in a transcript line and keeps every other byte. It scans
// rather than parses because a screenshot line runs to MBs and is read again every few seconds. JSON quoted
// inside a string never matches: its quotes are escaped.
func omitImageData(line string) string {
	for _, p := range imagePayloads {
		line = emptyImagePayload(line, p.object, p.payload, p.mime)
	}
	return line
}

func emptyImagePayload(line, object, payload, mime string) string {
	var out strings.Builder
	kept, pos := 0, 0
	for {
		i := strings.Index(line[pos:], object)
		if i < 0 {
			break
		}
		pos += i + len(object)
		// the keys read here all come before the object's first closing brace, and base64 holds none
		end := strings.IndexByte(line[pos:], '}')
		if end < 0 {
			break
		}
		fields := line[pos : pos+end]
		at := strings.Index(fields, payload)
		if at < 0 || !strings.Contains(fields, mime) {
			continue
		}
		start := pos + at + len(payload)
		size := strings.IndexByte(line[start:], '"')
		if size < 0 {
			break
		}
		out.WriteString(line[kept:start])
		kept = start + size
		pos = kept
	}
	if kept == 0 {
		return line
	}
	out.WriteString(line[kept:])
	return out.String()
}

// transcriptTailer reads only the kept lines appended to a file since the last call.
// It buffers a partial (non-newline-terminated) trailing line until its newline
// arrives, and resets on truncation/rotation (size shrinks below the read offset).
// The transcript is append-only JSONL; the projection tolerates the rare malformed
// line, so this stays deliberately simple.
type transcriptTailer struct {
	offset  int64
	partial []byte
}

func (t *transcriptTailer) readNew(path string) ([]string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	size := info.Size()
	if size < t.offset {
		t.offset = 0
		t.partial = nil
	}
	if size == t.offset {
		return nil, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if _, err := f.Seek(t.offset, io.SeekStart); err != nil {
		return nil, err
	}
	data, err := io.ReadAll(f)
	if err != nil {
		return nil, err
	}
	// advance by what was read, not by size: ReadAll runs to the current end, past bytes appended since Stat
	t.offset += int64(len(data))
	buf := append(t.partial, data...)
	var lines []string
	start := 0
	for i := 0; i < len(buf); i++ {
		if buf[i] != '\n' {
			continue
		}
		if line := bytes.TrimRight(buf[start:i], "\r"); keepsLine(path, line) {
			lines = append(lines, string(line))
		}
		start = i + 1
	}
	t.partial = append([]byte(nil), buf[start:]...)
	return lines, nil
}

// streamTranscript emits the transcript backlog (last tailLines, or the whole file for a negative
// tailLines — Pi's full-history stream) then watches the containing directory and pushes
// newly-appended lines as they arrive. Returns when ctx is cancelled or on a fatal error (the
// caller forwards the error onto the channel).
func streamTranscript(ctx context.Context, path string, tailLines int, ch chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate]) error {
	if path == "" {
		return fmt.Errorf("transcript path is required")
	}
	if tailLines == 0 {
		tailLines = defaultTranscriptTailLines
	}

	// Establish the watch before snapshotting the backlog so no append between the two
	// is lost: a write during setup is captured by the backlog read (the queued event then
	// yields a no-op readNew), and every write after it is guaranteed to fire an event.
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		return fmt.Errorf("creating watcher: %w", err)
	}
	defer watcher.Close()
	target := filepath.Clean(path)
	dir := filepath.Dir(target)
	// a run member reports its transcript path before Claude creates its project folder, so watch the
	// nearest existing ancestor and move the watch down as each missing folder appears.
	watched, err := nearestExistingDir(dir)
	if err != nil {
		return fmt.Errorf("watching transcript dir: %w", err)
	}
	if err := watcher.Add(watched); err != nil {
		return fmt.Errorf("watching transcript dir: %w", err)
	}
	if watched != dir {
		if watched, err = descendWatch(watcher, watched, dir); err != nil {
			return err
		}
	}

	tailer := &transcriptTailer{}
	sendBacklog := func() error {
		if tailLines > 0 && tailer.offset == 0 {
			// one extra line: readTail counts an unterminated last line, which readNew holds back
			if off, err := transcriptTailOffset(path, tailLines+1); err == nil {
				tailer.offset = off
			}
		}
		backlog, err := tailer.readNew(path)
		// a not-yet-existing file is expected: a freshly-spawned worker reports its transcript path before
		// Claude creates the JSONL. Stay open with an empty backlog and let the dir watch pick up the file's
		// Create event — don't abort, or the stream dies permanently until the panel remounts.
		if err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("reading transcript: %w", err)
		}
		if tailLines > 0 && len(backlog) > tailLines {
			backlog = backlog[len(backlog)-tailLines:]
		}
		ch <- wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate]{Response: wshrpc.AgentTranscriptUpdate{Lines: backlog}}
		return nil
	}
	if watched == dir {
		if err := sendBacklog(); err != nil {
			return err
		}
	} else {
		// the caller sees an open stream at once, as for a missing file
		ch <- wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate]{Response: wshrpc.AgentTranscriptUpdate{Lines: nil}}
	}

	for {
		select {
		case <-ctx.Done():
			return nil
		case event, ok := <-watcher.Events:
			if !ok {
				return nil
			}
			if watched != dir {
				if event.Op&fsnotify.Create == 0 || filepath.Clean(event.Name) != nextPathDir(watched, dir) {
					continue
				}
				if watched, err = descendWatch(watcher, watched, dir); err != nil {
					return err
				}
				// lines written before the final watch arrived are read from offset 0 here
				if watched == dir {
					if err := sendBacklog(); err != nil {
						return err
					}
				}
				continue
			}
			if filepath.Clean(event.Name) != target {
				continue
			}
			if event.Op&(fsnotify.Write|fsnotify.Create) == 0 {
				continue
			}
			lines, err := tailer.readNew(path)
			if err != nil {
				log.Printf("transcript tail read: %v\n", err)
				continue
			}
			if len(lines) == 0 {
				continue
			}
			ch <- wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate]{Response: wshrpc.AgentTranscriptUpdate{Lines: lines}}
		case werr, ok := <-watcher.Errors:
			if !ok {
				return nil
			}
			log.Printf("transcript watcher error: %v\n", werr)
		}
	}
}

// nearestExistingDir returns dir or its closest existing ancestor. A path with no existing ancestor at
// all is broken, so it errors rather than leaving a stream waiting forever.
func nearestExistingDir(dir string) (string, error) {
	for p := dir; ; {
		info, err := os.Stat(p)
		if err == nil {
			if !info.IsDir() {
				return "", fmt.Errorf("%s is not a directory", p)
			}
			return p, nil
		}
		if !os.IsNotExist(err) {
			return "", err
		}
		parent := filepath.Dir(p)
		if parent == p {
			return "", fmt.Errorf("no existing ancestor of %s", dir)
		}
		p = parent
	}
}

// nextPathDir returns the child of ancestor on the way down to dir.
func nextPathDir(ancestor, dir string) string {
	p := dir
	for parent := filepath.Dir(p); parent != ancestor && parent != p; parent = filepath.Dir(p) {
		p = parent
	}
	return p
}

// descendWatch moves the watch from watched down toward dir through every folder that exists by now, and
// returns the deepest one watched. The deeper watch is added before the old one goes, so a failed add
// keeps the stream watching where it was.
func descendWatch(watcher *fsnotify.Watcher, watched, dir string) (string, error) {
	for watched != dir {
		next := nextPathDir(watched, dir)
		info, err := os.Stat(next)
		if os.IsNotExist(err) {
			return watched, nil
		}
		if err != nil {
			return watched, fmt.Errorf("watching transcript dir: %w", err)
		}
		if !info.IsDir() {
			return watched, fmt.Errorf("watching transcript dir: %s is not a directory", next)
		}
		if err := watcher.Add(next); err != nil {
			// removed again between the stat and the add: keep waiting on the current level
			if os.IsNotExist(err) {
				return watched, nil
			}
			return watched, fmt.Errorf("watching transcript dir: %w", err)
		}
		if err := watcher.Remove(watched); err != nil {
			log.Printf("transcript watcher: removing watch on %s: %v\n", watched, err)
		}
		watched = next
	}
	return watched, nil
}

// subagentsDir derives the Claude Code subagents directory for a parent transcript path:
// <dir>/<basename without .jsonl>/subagents.
func subagentsDir(parentPath string) string {
	base := strings.TrimSuffix(filepath.Base(parentPath), ".jsonl")
	return filepath.Join(filepath.Dir(parentPath), base, "subagents")
}

// firstPromptOf extracts the human prompt from a subagent transcript's first record. That record is a
// user turn whose message.content is either a bare string or an array of {type,text} blocks.
func firstPromptOf(line string) string {
	var rec struct {
		Message struct {
			Content json.RawMessage `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal([]byte(line), &rec) != nil {
		return ""
	}
	var s string
	if json.Unmarshal(rec.Message.Content, &s) == nil {
		return strings.TrimSpace(s)
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(rec.Message.Content, &blocks) == nil {
		for _, b := range blocks {
			if b.Type == "text" && strings.TrimSpace(b.Text) != "" {
				return strings.TrimSpace(b.Text)
			}
		}
	}
	return ""
}

// listSubagents returns one SubagentFileInfo per agent-*.jsonl in the parent's subagents dir, sorted by
// StartedAtMs ascending. A missing dir yields an empty slice (not an error) — a parent that never
// spawned a subagent has no dir.
func listSubagents(parentPath string) ([]wshrpc.SubagentFileInfo, error) {
	if parentPath == "" {
		return nil, fmt.Errorf("parent transcript path is required")
	}
	matches, err := filepath.Glob(filepath.Join(subagentsDir(parentPath), "agent-*.jsonl"))
	if err != nil {
		return nil, fmt.Errorf("globbing subagents: %w", err)
	}
	subagentScans.prune(subagentsDir(parentPath), matches)
	infos := make([]wshrpc.SubagentFileInfo, 0, len(matches))
	for _, path := range matches {
		info, ok, err := subagentScans.subagentInfo(path)
		if err != nil {
			log.Printf("listing subagents: %v\n", err)
			continue
		}
		if ok {
			infos = append(infos, info)
		}
	}
	sort.Slice(infos, func(i, j int) bool { return infos[i].StartedAtMs < infos[j].StartedAtMs })
	return infos, nil
}
