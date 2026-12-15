// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentmsg

import (
	"strings"
	"sync"
	"testing"
)

func TestEnvelopeNamesTheSenderAndKeepsTheText(t *testing.T) {
	text := "rename the helper\nand rerun the tests"
	got := Envelope("design lead", "tab-1234", text)
	if !IsAgentMessage(got) {
		t.Fatalf("Envelope output is not an agent message: %q", got)
	}
	header, body, found := strings.Cut(got, "\n")
	if !found || body != text {
		t.Fatalf("body = %q, want the text unchanged after one header line", body)
	}
	for _, want := range []string{`"design lead"`, "tab tab-1234", "Not typed by the user"} {
		if !strings.Contains(header, want) {
			t.Errorf("header %q does not hold %q", header, want)
		}
	}
}

// a message is typed into the receiver's prompt, where a leading slash would run a command
func TestEnvelopeNeverStartsWithASlash(t *testing.T) {
	got := Envelope("a", "t1", "/clear")
	if strings.HasPrefix(got, "/") {
		t.Fatalf("envelope starts with a slash: %q", got)
	}
	if !strings.HasSuffix(got, "\n/clear") {
		t.Fatalf("envelope does not end with the text: %q", got)
	}
}

var workerNotices = map[string]func(string, string, []string) string{"finished": WorkerNotice, "exited": WorkerExitNotice, "standing by": WorkerStandingByNotice}

func TestWorkerNoticeIsOneAgentMessageLineNamingTheWorkersTab(t *testing.T) {
	for name, notice := range workerNotices {
		for saidName, said := range map[string][]string{
			"no user words": nil,
			"user words":    {"use the\r\nshared chip\u2028please", "100% sure"},
		} {
			t.Run(name+", "+saidName, func(t *testing.T) {
				got := notice("refactor helper", "tab-5678", said)
				if !IsAgentMessage(got) {
					t.Fatalf("notice is not an agent message: %q", got)
				}
				if strings.ContainsAny(got, "\r\n\u2028") {
					t.Errorf("notice is not one line: %q", got)
				}
				for _, want := range []string{`"refactor helper"`, "wsh agents read tab-5678"} {
					if !strings.Contains(got, want) {
						t.Errorf("notice %q does not hold %q", got, want)
					}
				}
			})
		}
	}
	if WorkerNotice("w", "t", nil) == WorkerExitNotice("w", "t", nil) {
		t.Error("an exited worker's notice reads as a finished one's")
	}
}

// the words follow the notice a worker sends without any, so a reader of notices still knows it
func TestWorkerNoticeQuotesTheUsersWords(t *testing.T) {
	long := strings.Repeat("é", 1001)
	cases := []struct {
		name string
		said []string
		want string
	}{
		{"none", nil, ""},
		{"one message", []string{"use the shared chip"}, `"use the shared chip"`},
		{"two messages", []string{"use the shared chip", "and keep the header"}, `"use the shared chip · and keep the header"`},
		{"line breaks and runs of spaces collapse", []string{" use the\n\n  shared\tchip "}, `"use the shared chip"`},
		{"a double quote cannot close the quotation", []string{`call it "Pay now"`}, `"call it 'Pay now'"`},
		{"1000 characters pass whole", []string{strings.Repeat("é", 1000)}, `"` + strings.Repeat("é", 1000) + `"`},
		{"a longer one is cut visibly", []string{long}, `"` + strings.Repeat("é", 999) + `…"`},
		{"blank messages are no words", []string{" \n"}, ""},
	}
	for _, c := range cases {
		for name, notice := range workerNotices {
			t.Run(c.name+", "+name, func(t *testing.T) {
				plain := notice("w", "tab-1", nil)
				rest, ok := strings.CutPrefix(notice("w", "tab-1", c.said), plain)
				if !ok {
					t.Fatalf("notice %q does not start as the one with no words, %q", notice("w", "tab-1", c.said), plain)
				}
				if c.want == "" {
					if rest != "" {
						t.Errorf("added %q, want nothing", rest)
					}
					return
				}
				if !strings.Contains(rest, c.want) {
					t.Errorf("added %q, want it to quote %s", rest, c.want)
				}
			})
		}
	}
}

func TestEnvelopeOrdinaryTextIsNotAnAgentMessage(t *testing.T) {
	for _, text := range []string{"", "fix the bug", "/compact", "[Request interrupted by user]", `he said [Message from agent "x"`} {
		if IsAgentMessage(text) {
			t.Errorf("IsAgentMessage(%q) = true", text)
		}
	}
}

func TestSendBackLockedUntilTheTurnEnds(t *testing.T) {
	t.Cleanup(func() { TurnEnded("b") })
	NoteSent("a", "b")
	if !SendBackLocked("b", "a") {
		t.Fatal("b may message a back within the turn a messaged it in")
	}
	if SendBackLocked("a", "b") {
		t.Fatal("a is locked from messaging b again")
	}
	if SendBackLocked("b", "c") {
		t.Fatal("b is locked from messaging c, which never messaged it")
	}
	TurnEnded("b")
	if SendBackLocked("b", "a") {
		t.Fatal("b is still locked after its turn ended")
	}
}

func TestSendBackLockIsSafeForConcurrentUse(t *testing.T) {
	t.Cleanup(func() { TurnEnded("x"); TurnEnded("y") })
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			NoteSent("x", "y")
			SendBackLocked("y", "x")
			TurnEnded("y")
			NoteSent("y", "x")
		}()
	}
	wg.Wait()
}

// a second sender in the same turn does not open the lock on the first
func TestSendBackLockedForEverySenderOfTheTurn(t *testing.T) {
	t.Cleanup(func() { TurnEnded("b") })
	NoteSent("a", "b")
	NoteSent("c", "b")
	for _, sender := range []string{"a", "c"} {
		if !SendBackLocked("b", sender) {
			t.Errorf("b may message %s, which messaged it this turn", sender)
		}
	}
	TurnEnded("b")
	for _, sender := range []string{"a", "c"} {
		if SendBackLocked("b", sender) {
			t.Errorf("b is still locked against %s after its turn ended", sender)
		}
	}
}
