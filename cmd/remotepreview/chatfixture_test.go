// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/remotemode"
)

// previewSink records what a stream sent; sent gets a value once the transcript arrived.
type previewSink struct {
	mu     sync.Mutex
	agents []remotemode.PhoneAgent
	lines  []string
	cut    bool
	sent   chan struct{}
}

func newPreviewSink() *previewSink { return &previewSink{sent: make(chan struct{}, 1)} }

func (s *previewSink) Agent(a remotemode.PhoneAgent) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.agents = append(s.agents, a)
	return nil
}

func (s *previewSink) Lines(lines []string, cut bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lines = append(s.lines, lines...)
	s.cut = cut
	s.sent <- struct{}{}
	return nil
}

func TestPreviewStreamsItsTranscripts(t *testing.T) {
	files, err := fs.Glob(testdata, "testdata/*.jsonl")
	if err != nil || len(files) == 0 {
		t.Fatalf("want embedded transcripts, got %v, %v", files, err)
	}
	for _, f := range files {
		for i, line := range previewLines(t, f) {
			var rec map[string]any
			if err := json.Unmarshal([]byte(line), &rec); err != nil {
				t.Fatalf("%s line %d: %v", f, i+1, err)
			}
		}
	}

	// siem-deploy waits on its permission menu: its last record is a Bash call nothing answered
	siem := previewLines(t, "testdata/siem-deploy.jsonl")
	var last struct {
		Message struct {
			Content []struct{ Type, Id, Name string }
		}
	}
	if err := json.Unmarshal([]byte(siem[len(siem)-1]), &last); err != nil {
		t.Fatal(err)
	}
	if c := last.Message.Content; len(c) != 1 || c[0].Type != "tool_use" || c[0].Name != "Bash" {
		t.Fatalf("siem-deploy: want a closing Bash tool_use, got %+v", last.Message.Content)
	}
	for _, line := range siem {
		if strings.Contains(line, `"tool_use_id":"`+last.Message.Content[0].Id+`"`) {
			t.Fatal("siem-deploy: the closing Bash call must have no tool_result")
		}
	}

	// a stream sends the agent, then its whole transcript; a cancelled ctx ends it without a reason
	now := time.Now()
	for _, fixture := range []string{fixtureMain, fixtureChat} {
		p, err := newPreview(fixture, now, io.Discard)
		if err != nil {
			t.Fatal(err)
		}
		_, agents, _ := fixtureState(fixture, now)
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		for _, a := range agents {
			if a.Since <= 0 || a.Since > now.UnixMilli() {
				t.Errorf("%s: since %d is not in the past", a.Tab, a.Since)
			}
			sink := newPreviewSink()
			if err := p.stream(ctx, a.Tab, sink); err != nil {
				t.Fatalf("stream %s: %v", a.Tab, err)
			}
			if !reflect.DeepEqual(sink.agents, []remotemode.PhoneAgent{a.PhoneAgent}) {
				t.Fatalf("stream %s: want the agent once, got %+v", a.Tab, sink.agents)
			}
			if want := previewLines(t, "testdata/"+a.transcript+".jsonl"); !slices.Equal(sink.lines, want) {
				t.Fatalf("stream %s: want the %d transcript lines, got %d", a.Tab, len(want), len(sink.lines))
			}
			if sink.cut != a.cut {
				t.Fatalf("stream %s: cut = %v, want %v", a.Tab, sink.cut, a.cut)
			}
		}
	}
}

func TestPreviewRecordsInput(t *testing.T) {
	var out bytes.Buffer
	p, err := newPreview(fixtureChat, time.Now(), &out)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	for tab, act := range map[string]remotemode.AgentAction{
		"fx-siem-deploy": {Kind: remotemode.ActionDeny, PermId: "fx-perm-restart", Text: "restart it after 18:00"},
		"fx-nope":        {Kind: remotemode.ActionStop},
	} {
		err := p.act(ctx, tab, act)
		if gone := errors.Is(err, remotemode.ErrExited); gone != (tab == "fx-nope") {
			t.Fatalf("act on %s = %v", tab, err)
		}
	}
	want := `REMOTEPREVIEW input {"tab":"fx-siem-deploy","action":"deny","text":"restart it after 18:00","permid":"fx-perm-restart"}` + "\n"
	if out.String() != want {
		t.Fatalf("recorded:\n%s\nwant:\n%s", out.String(), want)
	}
}

func TestExitingAgentEndsItsOpenStream(t *testing.T) {
	p, err := newPreview(fixtureChat, time.Now(), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	sink, done := newPreviewSink(), make(chan error, 1)
	go func() { done <- p.stream(ctx, exitingTab, sink) }()
	<-sink.sent
	if err := p.act(ctx, exitingTab, remotemode.AgentAction{Kind: remotemode.ActionSend, Text: "/exit"}); err != nil {
		t.Fatal(err)
	}
	if err := <-done; !errors.Is(err, remotemode.ErrExited) {
		t.Fatalf("the open stream = %v, want ErrExited", err)
	}
	agents, _ := p.agentList(ctx)
	if slices.ContainsFunc(agents, func(a remotemode.PhoneAgent) bool { return a.Tab == exitingTab }) {
		t.Fatal("an exited agent is still listed")
	}
}

func previewLines(t *testing.T, name string) []string {
	t.Helper()
	data, err := testdata.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	lines := transcriptLines(data)
	if len(lines) == 0 {
		t.Fatalf("%s is empty", name)
	}
	return lines
}
