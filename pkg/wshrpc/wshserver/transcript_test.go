// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func TestReadTranscriptTail(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "t.jsonl")
	// blank line in the middle must be skipped
	if err := os.WriteFile(path, []byte("a\n\nb\nc\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	all, err := readTranscriptTail(path, 0)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(all) != 3 {
		t.Fatalf("want 3 non-empty lines, got %d (%v)", len(all), all)
	}

	tail, err := readTranscriptTail(path, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(tail) != 2 || tail[0] != "b" || tail[1] != "c" {
		t.Fatalf("want [b c], got %v", tail)
	}

	if _, err := readTranscriptTail(filepath.Join(dir, "nope.jsonl"), 0); err == nil {
		t.Fatal("expected error for missing file")
	}
	if _, err := readTranscriptTail("", 0); err == nil {
		t.Fatal("expected error for empty path")
	}
	if _, err := readTranscriptTail(dir, 0); err == nil {
		t.Fatal("expected error when path is a directory")
	}
}

// taillines/maxlines -1 requests complete history: every complete line comes back, while a positive
// limit still tails (the bounded behavior all other runtimes use). Pi alone requests the full read.
func TestReadTranscriptTailNegativeIsAllLines(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "t.jsonl")
	var b strings.Builder
	for i := 0; i < defaultTranscriptTailLines+25; i++ {
		b.WriteString(fmt.Sprintf("line-%d\n", i))
	}
	writeFile(t, path, b.String())

	all, err := readTranscriptTail(path, -1)
	if err != nil {
		t.Fatalf("readTranscriptTail(-1): %v", err)
	}
	if len(all) != defaultTranscriptTailLines+25 {
		t.Fatalf("want all %d lines, got %d", defaultTranscriptTailLines+25, len(all))
	}

	tail, err := readTranscriptTail(path, defaultTranscriptTailLines)
	if err != nil {
		t.Fatalf("readTranscriptTail(default): %v", err)
	}
	if len(tail) != defaultTranscriptTailLines {
		t.Fatalf("want default %d tail lines, got %d", defaultTranscriptTailLines, len(tail))
	}
}

// streamTranscript with tailLines -1 sends the whole backlog; a positive tailLines still truncates.
func TestStreamTranscriptNegativeTailSendsAllBacklog(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	var b strings.Builder
	for i := 0; i < defaultTranscriptTailLines+10; i++ {
		b.WriteString(fmt.Sprintf("{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"l%d\"}]}}\n", i))
	}
	writeFile(t, path, b.String())

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch := make(chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], 16)
	done := make(chan struct{})
	go func() {
		_ = streamTranscript(ctx, path, -1, ch)
		close(done)
	}()

	select {
	case msg := <-ch:
		if msg.Error != nil {
			t.Fatalf("backlog error: %v", msg.Error)
		}
		if len(msg.Response.Lines) != defaultTranscriptTailLines+10 {
			t.Fatalf("want all %d backlog lines, got %d", defaultTranscriptTailLines+10, len(msg.Response.Lines))
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for backlog")
	}

	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("streamTranscript did not return after cancel")
	}
}

func TestReadTranscriptHead(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "t.jsonl")
	// blank line in the middle must be skipped
	if err := os.WriteFile(path, []byte("a\n\nb\nc\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	all, err := readTranscriptHead(path, 0)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(all) != 3 {
		t.Fatalf("want 3 non-empty lines, got %d (%v)", len(all), all)
	}

	head, err := readTranscriptHead(path, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(head) != 2 || head[0] != "a" || head[1] != "b" {
		t.Fatalf("want [a b], got %v", head)
	}

	if _, err := readTranscriptHead(filepath.Join(dir, "nope.jsonl"), 0); err == nil {
		t.Fatal("expected error for missing file")
	}
	if _, err := readTranscriptHead("", 0); err == nil {
		t.Fatal("expected error for empty path")
	}
	if _, err := readTranscriptHead(dir, 0); err == nil {
		t.Fatal("expected error when path is a directory")
	}
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0644); err != nil {
		t.Fatalf("write: %v", err)
	}
}

func appendFile(t *testing.T, path, content string) {
	t.Helper()
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0644)
	if err != nil {
		t.Fatalf("open append: %v", err)
	}
	defer f.Close()
	if _, err := f.WriteString(content); err != nil {
		t.Fatalf("append: %v", err)
	}
}

func TestTranscriptTailer(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "t.jsonl")
	writeFile(t, path, "a\nb\n")
	tl := &transcriptTailer{}

	got, err := tl.readNew(path)
	if err != nil {
		t.Fatalf("readNew: %v", err)
	}
	if !reflect.DeepEqual(got, []string{"a", "b"}) {
		t.Fatalf("initial: got %v", got)
	}

	// no change -> no lines
	got, _ = tl.readNew(path)
	if len(got) != 0 {
		t.Fatalf("no-change: got %v", got)
	}

	// partial line buffered until its newline arrives, then joined
	appendFile(t, path, "c")
	got, _ = tl.readNew(path)
	if len(got) != 0 {
		t.Fatalf("partial: expected none, got %v", got)
	}
	appendFile(t, path, "d\n")
	got, _ = tl.readNew(path)
	if !reflect.DeepEqual(got, []string{"cd"}) {
		t.Fatalf("join: got %v", got)
	}

	// truncation resets the offset
	writeFile(t, path, "x\n")
	got, _ = tl.readNew(path)
	if !reflect.DeepEqual(got, []string{"x"}) {
		t.Fatalf("truncate: got %v", got)
	}
}

// bytes appended between the size check and the read must be counted once: offsetting by the stat size
// re-read them on the next call, duplicating lines, and a re-read that ended mid-line glued the saved
// partial onto repeated bytes, a malformed line in place of the real one
func TestTranscriptTailerConcurrentAppends(t *testing.T) {
	path := filepath.Join(t.TempDir(), "t.jsonl")
	writeFile(t, path, "")
	const total = 3000
	go func() {
		f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
		if err != nil {
			return
		}
		defer f.Close()
		for i := 0; i < total; i++ {
			line := fmt.Sprintf("{\"n\":%d}\n", i)
			// two writes, so a read can end mid-line
			f.WriteString(line[:4])
			f.WriteString(line[4:])
		}
	}()

	tl := &transcriptTailer{}
	var got []string
	deadline := time.Now().Add(10 * time.Second)
	for len(got) < total && time.Now().Before(deadline) {
		lines, err := tl.readNew(path)
		if err != nil {
			t.Fatalf("readNew: %v", err)
		}
		got = append(got, lines...)
	}
	if len(got) != total {
		t.Fatalf("read %d lines, want %d", len(got), total)
	}
	for i, line := range got {
		if want := fmt.Sprintf("{\"n\":%d}", i); line != want {
			t.Fatalf("line %d = %q, want %q", i, line, want)
		}
	}
}

func TestStreamTranscript(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	writeFile(t, path, `{"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}}`+"\n")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch := make(chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], 16)
	done := make(chan struct{})
	go func() {
		_ = streamTranscript(ctx, path, 100, ch)
		close(done)
	}()

	// backlog chunk
	select {
	case msg := <-ch:
		if msg.Error != nil || len(msg.Response.Lines) != 1 {
			t.Fatalf("backlog: %+v", msg)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for backlog")
	}

	// append -> incremental chunk
	appendFile(t, path, `{"type":"assistant","message":{"content":[{"type":"text","text":"world"}]}}`+"\n")
	select {
	case msg := <-ch:
		if msg.Error != nil || len(msg.Response.Lines) != 1 {
			t.Fatalf("increment: %+v", msg)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timeout waiting for increment")
	}

	// cancel -> loop returns
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("streamTranscript did not return after cancel")
	}
}

// A freshly-spawned worker reports its transcript path (SessionStart hook) before Claude has created
// the JSONL file on disk. The stream must not die on the absent file — it must watch the dir and pick
// up the file once it appears. Regression guard for the "run shows no transcript until you tab away
// and back" bug (the tab switch remounted RunBody, which re-attempted the by-then-existing file).
func TestStreamTranscriptFileCreatedLater(t *testing.T) {
	dir := t.TempDir() // dir exists; the file does not yet
	path := filepath.Join(dir, "later.jsonl")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch := make(chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], 16)
	done := make(chan struct{})
	var streamErr error
	go func() {
		streamErr = streamTranscript(ctx, path, 100, ch)
		close(done)
	}()

	// empty backlog for the not-yet-existing file — the stream must stay open, not error out
	select {
	case msg := <-ch:
		if msg.Error != nil {
			t.Fatalf("initial backlog errored on missing file: %v", msg.Error)
		}
		if len(msg.Response.Lines) != 0 {
			t.Fatalf("want empty backlog, got %v", msg.Response.Lines)
		}
	case <-done:
		t.Fatalf("streamTranscript returned before the file was created: %v", streamErr)
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for empty backlog")
	}

	// the file appears after the stream started -> its lines must be delivered
	writeFile(t, path, `{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}`+"\n")
	select {
	case msg := <-ch:
		if msg.Error != nil || len(msg.Response.Lines) != 1 {
			t.Fatalf("increment after create: %+v", msg)
		}
	case <-done:
		t.Fatalf("streamTranscript returned before delivering created lines: %v", streamErr)
	case <-time.After(3 * time.Second):
		t.Fatal("timeout waiting for created-file lines")
	}

	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("streamTranscript did not return after cancel")
	}
}

// runTranscriptStream starts streamTranscript on path and returns its channel and a channel that yields
// its return value.
func runTranscriptStream(ctx context.Context, path string) (chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], chan error) {
	ch := make(chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], 16)
	done := make(chan error, 1)
	go func() { done <- streamTranscript(ctx, path, 100, ch) }()
	return ch, done
}

// collectTranscriptLines reads chunks until want lines arrived, failing on an error, an early return or
// the timeout.
func collectTranscriptLines(t *testing.T, ch chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], done chan error, want int, timeout time.Duration) []string {
	t.Helper()
	var got []string
	deadline := time.After(timeout)
	for len(got) < want {
		select {
		case msg := <-ch:
			if msg.Error != nil {
				t.Fatalf("stream error: %v", msg.Error)
			}
			got = append(got, msg.Response.Lines...)
		case err := <-done:
			t.Fatalf("streamTranscript returned early after %v: %v", got, err)
		case <-deadline:
			t.Fatalf("timeout: want %d lines, got %v", want, got)
		}
	}
	return got
}

// P1: a run member reports its transcript path before Claude creates ~/.claude/projects/<slug>/, so the
// stream must wait for the missing folders (here two levels) rather than fail on the watch.
func TestStreamTranscriptWaitsForMissingDir(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "a", "b")
	path := filepath.Join(dir, "s.jsonl")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch, done := runTranscriptStream(ctx, path)

	select {
	case msg := <-ch:
		if msg.Error != nil || len(msg.Response.Lines) != 0 {
			t.Fatalf("want one empty backlog, got %+v", msg)
		}
	case err := <-done:
		t.Fatalf("streamTranscript returned on a missing folder: %v", err)
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for empty backlog")
	}

	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, path, `{"type":"user","n":1}`+"\n"+`{"type":"user","n":2}`+"\n")
	got := collectTranscriptLines(t, ch, done, 2, 5*time.Second)
	if len(got) != 2 {
		t.Fatalf("want exactly 2 lines, got %v", got)
	}

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("cancel: want nil, got %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("streamTranscript did not return after cancel")
	}
}

// the folder and a line can both land before the stream watches the folder: the backlog read at the final
// level must pick the line up.
func TestStreamTranscriptReadsLinesWrittenBeforeWatch(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "a")
	path := filepath.Join(dir, "s.jsonl")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch, done := runTranscriptStream(ctx, path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, path, `{"type":"user","n":1}`+"\n")

	got := collectTranscriptLines(t, ch, done, 1, 5*time.Second)
	if len(got) != 1 {
		t.Fatalf("want exactly 1 line, got %v", got)
	}
}

// a path with no existing ancestor at all is broken: the stream fails instead of waiting forever.
func TestStreamTranscriptNoAncestorFails(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("every absolute path has / as an existing ancestor off Windows")
	}
	var volume string
	for c := 'Z'; c >= 'D'; c-- {
		if _, err := os.Stat(string(c) + `:\`); os.IsNotExist(err) {
			volume = string(c) + `:\`
			break
		}
	}
	if volume == "" {
		t.Skip("no unused drive letter")
	}
	path := filepath.Join(volume, "nope", "s.jsonl")

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	_, done := runTranscriptStream(ctx, path)
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("want an error for a path with no existing ancestor")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("streamTranscript hung on a path with no existing ancestor")
	}
}

func TestListSubagents(t *testing.T) {
	dir := t.TempDir()
	parent := filepath.Join(dir, "sess.jsonl")
	if err := os.WriteFile(parent, []byte(`{"type":"user"}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	subdir := filepath.Join(dir, "sess", "subagents")
	if err := os.MkdirAll(subdir, 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(id, prompt string) {
		rec := `{"agentId":"` + id + `","type":"user","message":{"content":"` + prompt + `"}}` + "\n"
		if err := os.WriteFile(filepath.Join(subdir, "agent-"+id+".jsonl"), []byte(rec), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("aaa", "Explore the repo")
	write("bbb", "Plan the work")

	infos, err := listSubagents(parent)
	if err != nil {
		t.Fatal(err)
	}
	if len(infos) != 2 {
		t.Fatalf("want 2 infos, got %d", len(infos))
	}
	byId := map[string]wshrpc.SubagentFileInfo{}
	for _, in := range infos {
		byId[in.AgentId] = in
	}
	if byId["aaa"].FirstPrompt != "Explore the repo" {
		t.Errorf("firstPrompt aaa = %q", byId["aaa"].FirstPrompt)
	}
	if byId["bbb"].TranscriptPath != filepath.Join(subdir, "agent-bbb.jsonl") {
		t.Errorf("transcriptPath bbb = %q", byId["bbb"].TranscriptPath)
	}
}

func TestListSubagentsMissingDir(t *testing.T) {
	dir := t.TempDir()
	parent := filepath.Join(dir, "none.jsonl")
	if err := os.WriteFile(parent, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	infos, err := listSubagents(parent)
	if err != nil {
		t.Fatalf("missing subagents dir must not error: %v", err)
	}
	if len(infos) != 0 {
		t.Fatalf("want 0 infos, got %d", len(infos))
	}
}

func TestSubagentDoneSignal(t *testing.T) {
	dir := t.TempDir()
	parent := filepath.Join(dir, "sess.jsonl")
	if err := os.WriteFile(parent, []byte(`{"type":"user"}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	subdir := filepath.Join(dir, "sess", "subagents")
	if err := os.MkdirAll(subdir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeRecs := func(id string, recs ...string) {
		if err := os.WriteFile(filepath.Join(subdir, "agent-"+id+".jsonl"), []byte(strings.Join(recs, "\n")+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// terminated: last record is an assistant text turn
	writeRecs("done1",
		`{"agentId":"done1","type":"user","message":{"content":"Explore"}}`,
		`{"type":"assistant","message":{"stop_reason":"end_turn","content":[{"type":"text","text":"result"}]}}`)
	// live: last record is a pending tool_use
	writeRecs("live1",
		`{"agentId":"live1","type":"user","message":{"content":"Plan"}}`,
		`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read"}]}}`)

	infos, err := listSubagents(parent)
	if err != nil {
		t.Fatal(err)
	}
	byId := map[string]wshrpc.SubagentFileInfo{}
	for _, in := range infos {
		byId[in.AgentId] = in
	}
	if !byId["done1"].Done {
		t.Errorf("done1: want Done=true")
	}
	if byId["live1"].Done {
		t.Errorf("live1: want Done=false (pending tool_use)")
	}
}

func TestGitBashPath(t *testing.T) {
	tmp := `C:\Users\me\AppData\Local\Temp`
	cases := []struct{ in, want string }{
		{"/tmp/taskdev.log", tmp + `\taskdev.log`},
		{"/tmp", tmp},
		{"/c/Users/me/out.log", `C:\Users\me\out.log`},
		{"/d", `D:\`},
		{`C:\Users\me\out.log`, `C:\Users\me\out.log`},
		{"/usr/share/x", "/usr/share/x"},
		{"/tmpfoo/x", "/tmpfoo/x"},
	}
	for _, c := range cases {
		if got := gitBashPath(c.in, tmp); got != c.want {
			t.Errorf("gitBashPath(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestTempVarPath(t *testing.T) {
	tmp := filepath.Join("base", "temp")
	cases := []struct{ in, want string }{
		{"$TEMP/claude/dev.log", filepath.Join(tmp, "claude", "dev.log")},
		{"${TMPDIR}/a.log", filepath.Join(tmp, "a.log")},
		{`$TMP\a.log`, filepath.Join(tmp, "a.log")},
		{"$TEMP", tmp},
		{"$TEMPLATE/a.log", "$TEMPLATE/a.log"},
		{"$HOME/a.log", "$HOME/a.log"},
	}
	for _, c := range cases {
		if got := tempVarPath(c.in, tmp); got != c.want {
			t.Errorf("tempVarPath(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

// boundedTranscript is a transcript that exercises the bounded readers' edges: a 2 MB line (past any
// block and bufio size), blank and whitespace-only lines, CRLF endings and an unterminated last line.
func boundedTranscript() string {
	var b strings.Builder
	for i := 0; i < 300; i++ {
		fmt.Fprintf(&b, "{\"n\":%d,\"pad\":\"%s\"}\n", i, strings.Repeat("x", i*37%900))
		switch i {
		case 7:
			b.WriteString("\n   \n")
		case 120:
			b.WriteString("{\"big\":\"" + strings.Repeat("y", 2<<20) + "\"}\n")
		case 200:
			b.WriteString("{\"crlf\":1}\r\n\r\n")
		}
	}
	b.WriteString("{\"partial\":true")
	return b.String()
}

// the bounded tail and head reads return exactly what the whole-file read does, sliced
func TestTranscriptBoundedReadsMatchWholeFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "t.jsonl")
	writeFile(t, path, boundedTranscript())
	all, err := readTranscriptLines(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range []int{1, 2, 3, 50, 99, 100, 101, 180, 181, 182, len(all) - 1, len(all), len(all) + 5} {
		tail, err := readTranscriptTail(path, n)
		if err != nil {
			t.Fatal(err)
		}
		want := all[max(0, len(all)-n):]
		if !reflect.DeepEqual(tail, want) {
			t.Fatalf("tail %d: got %d lines, want %d (first got %.40q, want %.40q)", n, len(tail), len(want), tail[0], want[0])
		}
		head, err := readTranscriptHead(path, n)
		if err != nil {
			t.Fatal(err)
		}
		if want := all[:min(n, len(all))]; !reflect.DeepEqual(head, want) {
			t.Fatalf("head %d: got %d lines, want %d", n, len(head), len(want))
		}
	}
}

// the tail read stops at a line boundary once it holds n lines, so it reads the tail, not the file
func TestReadTailReadsTheTail(t *testing.T) {
	path := filepath.Join(t.TempDir(), "t.jsonl")
	content := boundedTranscript()
	writeFile(t, path, content)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	size := int64(len(content))
	// what readTail returned is every line of the file from off on that is not blank
	sameLines := func(lines [][]byte, off int64) bool {
		var want []string
		for _, ln := range strings.Split(content[off:], "\n") {
			if strings.TrimSpace(ln) != "" {
				want = append(want, ln)
			}
		}
		return reflect.DeepEqual(lineStrings(lines), want)
	}
	for _, n := range []int{1, 2, 50} {
		off, lines, err := readTail(f, size, n)
		if err != nil {
			t.Fatal(err)
		}
		if off == 0 || content[off-1] != '\n' || len(lines) < n || !sameLines(lines, off) {
			t.Fatalf("n=%d: off %d, %d lines: want a line boundary and every line from it on", n, off, len(lines))
		}
		// the last 50 lines are under 64 KB, so one or two blocks hold them
		if size-off > 2*tailBlockSize {
			t.Errorf("n=%d: read %d bytes of a %d-byte file", n, size-off, size)
		}
	}
	if off, lines, err := readTail(f, size, 100000); err != nil || off != 0 || !sameLines(lines, 0) {
		t.Errorf("more lines than the file: off %d, %d lines, err %v; want the whole file", off, len(lines), err)
	}
}

// a stream backlog with a line limit starts at the tail and then follows appends as before
func TestStreamTranscriptBacklogStartsAtTail(t *testing.T) {
	path := filepath.Join(t.TempDir(), "t.jsonl")
	writeFile(t, path, "a\nb\n\nc\n")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch := make(chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], 8)
	go func() { _ = streamTranscript(ctx, path, 2, ch) }()
	first := <-ch
	if !reflect.DeepEqual(first.Response.Lines, []string{"b", "c"}) {
		t.Fatalf("backlog = %v, want [b c]", first.Response.Lines)
	}
	appendFile(t, path, "d\n")
	select {
	case next := <-ch:
		if !reflect.DeepEqual(next.Response.Lines, []string{"d"}) {
			t.Fatalf("append = %v, want [d]", next.Response.Lines)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no update after append")
	}
}

func TestGetAgentTranscriptOmitImages(t *testing.T) {
	// the base64 alphabet's symbols included, and long enough to span a read block
	png := strings.Repeat("iVBORw0KGgo+/A", 10000) + "=="
	// a screenshot line as Claude Code writes it, the payload once in the block and once under toolUseResult
	screenshot := func(payload string) string {
		return `{"type":"user","message":{"role":"user","content":[{"tool_use_id":"toolu_1","type":"tool_result","content":[` +
			`{"type":"text","text":"a } b"},{"type":"image","source":{"type":"base64","data":"` + payload + `","media_type":"image/png"}}]}]},` +
			`"toolUseResult":{"type":"image","file":{"base64":"` + payload + `","type":"image/png","originalSize":9,"dimensions":{"originalWidth":4}}},"uuid":"u1"}`
	}
	// the other key order, and two images in one line
	pasted := func(payload string) string {
		img := `{"type":"image","source":{"media_type":"image/jpeg","type":"base64","data":"` + payload + `"}}`
		return `{"type":"user","message":{"content":[` + img + `,` + img + `]},"n":1.50}`
	}
	quoted, err := json.Marshal(screenshot("AAAA"))
	if err != nil {
		t.Fatal(err)
	}
	same := func(line string) [2]string { return [2]string{line, line} }
	// each line as written, then as it reads with omitimages
	cases := [][2]string{
		same(`{"type":"assistant","message":{"content":[{"type":"text","text":"plain \u003c <"}]},  "spaced": 1}`),
		{screenshot(png), screenshot("")},
		same(`{"type":"assistant","message":{"content":[{"type":"text","text":` + string(quoted) + `}]}}`),
		same(`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{"content":` + string(quoted) + `}}]}}`),
		{pasted(png), pasted("")},
		same(`{"type":"user","message":{"content":[{"type":"document","source":{"type":"base64","media_type":"application/pdf","data":"JVBERi0="}}]},` +
			`"toolUseResult":{"type":"pdf","file":{"filePath":"a.pdf","base64":"JVBERi0="}}}`),
		same(`{"type":"user","message":{"content":[{"type":"image","source":{"type":"url","url":"https://x/a.png"}}]}}`),
		same(`{"cut":{"source":{"media_type":"image/png","data":"iVBO`),
	}
	var written, omitted []string
	for _, c := range cases {
		written = append(written, c[0])
		omitted = append(omitted, c[1])
	}
	path := filepath.Join(t.TempDir(), "t.jsonl")
	writeFile(t, path, strings.Join(written, "\n")+"\n")

	for _, c := range []struct {
		name string
		data wshrpc.CommandGetAgentTranscriptData
		want []string
	}{
		{"tail keeps images", wshrpc.CommandGetAgentTranscriptData{Path: path}, written},
		{"tail omits images", wshrpc.CommandGetAgentTranscriptData{Path: path, OmitImages: true}, omitted},
		{"head omits images", wshrpc.CommandGetAgentTranscriptData{Path: path, FromStart: true, OmitImages: true}, omitted},
	} {
		rtn, err := (&WshServer{}).GetAgentTranscriptCommand(context.Background(), c.data)
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if len(rtn.Lines) != len(c.want) {
			t.Fatalf("%s: got %d lines, want %d", c.name, len(rtn.Lines), len(c.want))
		}
		for i, got := range rtn.Lines {
			if got != c.want[i] {
				t.Errorf("%s: line %d = %.400q, want %.400q", c.name, i, got, c.want[i])
			}
		}
	}
}

// records as Claude Code writes them: an attachment's own type follows its attachment object
const (
	apiRequestLine     = `{"type":"api-request","sessionId":"s1","params":{"model":"m"},"keep":[]}`
	apiRequestBlobLine = `{"type":"api-request-blob","sessionId":"s1","hash":"h","message":{"role":"user","content":[{"type":"text","text":"hi"}]}}`
	skillListingLine   = `{"parentUuid":"p1","isSidechain":false,"attachment":{"type":"skill_listing","content":"a { b"},"type":"attachment","uuid":"a1","cwd":"C:\\w"}`
	queuedCommandLine  = `{"parentUuid":"p1","isSidechain":false,"attachment":{"type":"queued_command","prompt":"go \u003c on","commandMode":"prompt"},"type":"attachment",  "n":1.50}`
	pluginNoteLine     = `{"parentUuid":"p1","isSidechain":false,"agentId":"g1","attachment":{"type":"plugin_note","plugin":"arc","content":["x"]},"type":"attachment"}`
)

func userLine(text string) string {
	quoted, _ := json.Marshal(text)
	return `{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":` + string(quoted) + `}]}}`
}

// the lines both commands answer with: an unlimited and a bounded read agree with a stream's backlog
func transcriptAnswers(t *testing.T, path string, n int) map[string][]string {
	t.Helper()
	answers := map[string][]string{}
	for name, data := range map[string]wshrpc.CommandGetAgentTranscriptData{
		"tail": {Path: path, MaxLines: n},
		"head": {Path: path, MaxLines: n, FromStart: true},
		"full": {Path: path, MaxLines: -1},
	} {
		rtn, err := (&WshServer{}).GetAgentTranscriptCommand(context.Background(), data)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		answers[name] = rtn.Lines
	}
	for name, tail := range map[string]int{"backlog": n, "full backlog": -1} {
		ctx, cancel := context.WithCancel(context.Background())
		ch := (&WshServer{}).StreamAgentTranscriptCommand(ctx, wshrpc.CommandStreamAgentTranscriptData{Path: path, TailLines: tail})
		first := <-ch
		cancel()
		for range ch {
		}
		if first.Error != nil {
			t.Fatalf("%s: %v", name, first.Error)
		}
		answers[name] = first.Response.Lines
	}
	return answers
}

func TestTranscriptDropsUnreadRecords(t *testing.T) {
	assistant := `{"type":"assistant","message":{"content":[{"type":"text","text":"plain"}]}}`
	longMessage := `{"role":"assistant","content":[{"type":"text","text":"` + strings.Repeat("a, b } ", 20000) + `"}]}`
	quoted, _ := json.Marshal(apiRequestLine + skillListingLine)
	quotingMessage := `{"role":"user","content":` + string(quoted) + `}`
	cases := []struct {
		name string
		file string
		line string
		kept bool
	}{
		{"api-request", "t.jsonl", apiRequestLine, false},
		{"api-request-blob", "t.jsonl", apiRequestBlobLine, false},
		{"api-request-shape", "t.jsonl", `{"type":"api-request-shape","shape":{}}`, false},
		{"api-request type not first", "t.jsonl", `{"sessionId":"s1", "type": "api-request-route"}`, false},
		{"unread attachment", "t.jsonl", skillListingLine, false},
		{"attachment quoting a kept one", "t.jsonl", `{"attachment":{"type":"edited_text_file","content":{"type":"queued_command"}},"type":"attachment"}`, false},
		{"attachment of no type", "t.jsonl", `{"attachment":{"content":"x"},"type":"attachment"}`, false},
		{"queued_command", "t.jsonl", queuedCommandLine, true},
		{"plugin_note", "t.jsonl", pluginNoteLine, true},
		{"session start hook", "t.jsonl", `{"attachment":{"type":"hook_success","hookEvent":"SessionStart"},"type":"attachment","timestamp":"2026-12-15T00:00:00Z"}`, true},
		{"quoted api-request-blob", "t.jsonl", userLine(apiRequestBlobLine), true},
		{"quoted attachment", "t.jsonl", userLine(skillListingLine), true},
		{"nested copies", "t.jsonl", `{"type":"user","toolUseResult":{"rows":[` + apiRequestLine + `,` + skillListingLine + `]}}`, true},
		{"user record with an attachment field", "t.jsonl", `{"attachment":{"type":"skill_listing"},"type":"user"}`, false},
		{"api-request that does not parse", "t.jsonl", apiRequestBlobLine[:60], false},
		{"attachment that does not parse", "t.jsonl", skillListingLine[:90], false},
		{"queued_command that does not parse", "t.jsonl", queuedCommandLine[:90], true},
		{"user record that does not parse", "t.jsonl", `{"parentUuid":"p1","isSidechain":false,"type":"user","message":{"role":"us`, true},
		{"type after short fields", "t.jsonl", `{"parentUuid":null,"isSidechain":false,"type":"user","message":{"role":"user","content":"hi"}}`, true},
		{"assistant type after its message", "t.jsonl", `{"parentUuid":"p1","isSidechain":false,"message":` + longMessage + `,"type":"assistant","uuid":"u1"}`, true},
		{"api-request type after its message", "t.jsonl", `{"sessionId":"s1","message":` + longMessage + `,"type":"api-request-blob"}`, false},
		{"user type after a message quoting records", "t.jsonl", `{"parentUuid":"p1","message":` + quotingMessage + `,"type":"user"}`, true},
		{"attachment type before its attachment", "t.jsonl", `{"type":"attachment","attachment":{"type":"skill_listing"}}`, false},
		{"kept attachment whose type is not first", "t.jsonl", `{"attachment":{"origin":{"type":"skill_listing"},"type":"queued_command"},"type":"attachment"}`, true},
		{"pi message", "t.jsonl", `{"type":"message","id":"m1","message":{"role":"user","content":"hi"}}`, true},
		{"codex payload", "t.jsonl", `{"timestamp":"2026-12-15T00:00:00Z","type":"response_item","payload":{"type":"message"}}`, true},
		// a shell task's output peek shows the file as written
		{"shell output of a record", "task.output", apiRequestLine, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), c.file)
			writeFile(t, path, assistant+"\n"+c.line+"\n"+assistant+"\n")
			want := []string{assistant, assistant}
			if c.kept {
				want = []string{assistant, c.line, assistant}
			}
			for name, got := range transcriptAnswers(t, path, 10) {
				if !reflect.DeepEqual(got, want) {
					t.Errorf("%s = %q, want %q", name, got, want)
				}
			}
		})
	}
}

// the window counts kept lines: readers learn that the file holds more from how many lines come back
func TestTranscriptWindowCountsKeptLines(t *testing.T) {
	var b strings.Builder
	var kept []string
	// the padding puts dropped records across several read blocks
	blob := `{"type":"api-request-blob","message":"` + strings.Repeat("z", 9000) + `"}` + "\n"
	for i := range 60 {
		line := fmt.Sprintf(`{"type":"assistant","n":%d}`, i)
		kept = append(kept, line)
		b.WriteString(blob + skillListingLine + "\n" + line + "\n" + strings.Repeat(apiRequestLine+"\n", 3))
	}
	path := filepath.Join(t.TempDir(), "t.jsonl")
	writeFile(t, path, b.String())
	for _, n := range []int{1, 7, 59, 60, 61, 200} {
		last, first := kept[max(0, len(kept)-n):], kept[:min(n, len(kept))]
		want := map[string][]string{"tail": last, "backlog": last, "head": first, "full": kept, "full backlog": kept}
		for name, got := range transcriptAnswers(t, path, n) {
			if !reflect.DeepEqual(got, want[name]) {
				t.Errorf("%s %d: got %d lines, want %d", name, n, len(got), len(want[name]))
			}
		}
	}
}

// a transcript of dropped records alone is an empty answer, and the stream goes on to the next kept line
func TestTranscriptOfDroppedRecordsOnly(t *testing.T) {
	path := filepath.Join(t.TempDir(), "t.jsonl")
	writeFile(t, path, apiRequestLine+"\n"+skillListingLine+"\n")
	for name, got := range transcriptAnswers(t, path, 5) {
		if len(got) != 0 {
			t.Errorf("%s = %q, want no lines", name, got)
		}
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch, done := runTranscriptStream(ctx, path)
	if first := <-ch; first.Error != nil || len(first.Response.Lines) != 0 {
		t.Fatalf("backlog = %+v, want empty", first)
	}
	appendFile(t, path, apiRequestBlobLine+"\n"+queuedCommandLine+"\n"+skillListingLine+"\n"+pluginNoteLine+"\n")
	got := collectTranscriptLines(t, ch, done, 2, 5*time.Second)
	if want := []string{queuedCommandLine, pluginNoteLine}; !reflect.DeepEqual(got, want) {
		t.Fatalf("live lines = %q, want %q", got, want)
	}
}
