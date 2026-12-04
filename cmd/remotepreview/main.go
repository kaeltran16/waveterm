// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Command remotepreview serves the phone page on loopback with a fixture waiting list and an Access check
// that lets everything through, for the remote-phone and remote-chat CDP scenarios and for looking at the page by
// hand. A dev tool only: neither wavesrv nor build:backend builds it.
//
// It prints "REMOTEPREVIEW <url>" once it listens, then one "REMOTEPREVIEW <what> <json>" line for each answer,
// initiative action, subscribe, off and agent input the page sends, so a driver can check what reached it.
package main

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/remotemode"
	"github.com/wavetermdev/waveterm/pkg/remotemode/web"
)

const (
	linePrefix  = "REMOTEPREVIEW"
	fixtureMain = "main" // the Prototype's board
	// what the board has none of: rows with no chat, a finished initiative, items for the desk, and actions already gone
	fixtureMore  = "more"
	fixtureEmpty = "empty"
	// the question and the check-in answered at the desk meanwhile: the phone's answer reports gone
	withdrawnORef  = "block:fx-withdrawn"
	goneInitiative = "fx-ingest-split"
)

// the recorded transcripts a fixtureAgent names
//
//go:embed testdata/*.jsonl
var testdata embed.FS

// fixtureAgent is an agent and the testdata/<transcript>.jsonl its chat shows.
type fixtureAgent struct {
	remotemode.PhoneAgent
	transcript string
	// its stream says the transcript's start is cut off
	cut bool
}

func main() {
	fixture := flag.String("fixture", fixtureMain, "fixture to serve: main, more, empty or chat")
	// a restart must keep the port: the page's origin, its service worker and its last-reached time hang on it
	port := flag.Int("port", 0, "loopback port to listen on; 0 picks a free one")
	flag.Parse()
	p, err := newPreview(*fixture, time.Now(), os.Stdout)
	if err != nil {
		log.Fatal(err)
	}
	vapid, err := vapidPublic()
	if err != nil {
		log.Fatal(err)
	}
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		log.Fatal(err)
	}
	origin := "http://" + ln.Addr().String()
	fmt.Printf("%s %s/\n", linePrefix, origin)
	log.Fatal(http.Serve(ln, p.handler(origin, vapid)))
}

// preview is the fixture state behind the handler: the list shrinks as what waits is answered, and exitingTab's agent
// leaves it.
type preview struct {
	fixture string
	mu      sync.Mutex
	list    remotemode.WaitingList
	agents  []remotemode.PhoneAgent
	// transcripts holds each tab's recorded lines
	transcripts map[string][]string
	// cut holds the tabs whose lines are sent as a cut backlog
	cut map[string]bool
	// exited closes when exitingTab's agent exits
	exited chan struct{}
	out    io.Writer
}

func newPreview(fixture string, now time.Time, out io.Writer) (*preview, error) {
	list, agents, err := fixtureState(fixture, now)
	if err != nil {
		return nil, err
	}
	p := &preview{fixture: fixture, list: list, transcripts: map[string][]string{}, cut: map[string]bool{}, exited: make(chan struct{}), out: out}
	for _, a := range agents {
		data, err := testdata.ReadFile("testdata/" + a.transcript + ".jsonl")
		if err != nil {
			return nil, fmt.Errorf("transcript of %s: %w", a.Name, err)
		}
		p.agents = append(p.agents, a.PhoneAgent)
		p.transcripts[a.Tab] = transcriptLines(data)
		p.cut[a.Tab] = a.cut
	}
	return p, nil
}

func transcriptLines(data []byte) []string {
	var lines []string
	for line := range bytes.SplitSeq(data, []byte("\n")) {
		if line = bytes.TrimSpace(line); len(line) > 0 {
			lines = append(lines, string(line))
		}
	}
	return lines
}

func (p *preview) handler(origin, vapid string) http.Handler {
	return remotemode.NewHandler(remotemode.Deps{
		Static:      web.FS,
		Verify:      func(*http.Request) error { return nil },
		Origin:      origin,
		VapidPublic: vapid,
		Waiting:     p.waiting,
		Answer:      p.answer,
		Off: func(context.Context) error {
			p.record("off", struct{}{})
			return nil
		},
		Subscribe: func(_ context.Context, sub remotemode.PushSubscription) error {
			p.record("subscribe", sub)
			return nil
		},
		Agents:     p.agentList,
		Stream:     p.stream,
		Act:        p.act,
		Initiative: p.initiative,
	})
}

func (p *preview) agentList(context.Context) ([]remotemode.PhoneAgent, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(p.agents), nil
}

func (p *preview) lookup(tab string) (remotemode.PhoneAgent, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, a := range p.agents {
		if a.Tab == tab {
			return a, nil
		}
	}
	return remotemode.PhoneAgent{}, remotemode.ErrExited
}

// stream sends the agent and its whole transcript, then holds the stream open until the page leaves or the agent exits.
func (p *preview) stream(ctx context.Context, tab string, sink remotemode.StreamSink) error {
	a, err := p.lookup(tab)
	if err != nil {
		return err
	}
	if err := sink.Agent(a); err != nil {
		return err
	}
	if err := sink.Lines(p.transcripts[tab], p.cut[tab]); err != nil {
		return err
	}
	var exited chan struct{}
	if tab == exitingTab {
		exited = p.exited
	}
	select {
	case <-ctx.Done():
		return nil
	case <-exited:
		return remotemode.ErrExited
	}
}

// act records what would be typed into the agent; the state check is remotemode's, not the preview's.
func (p *preview) act(_ context.Context, tab string, act remotemode.AgentAction) error {
	if _, err := p.lookup(tab); err != nil {
		return err
	}
	p.record("input", struct {
		Tab    string `json:"tab"`
		Action string `json:"action"`
		Text   string `json:"text"`
		PermId string `json:"permid,omitempty"`
	}{tab, act.Kind, act.Text, act.PermId})
	if tab == exitingTab {
		p.mu.Lock()
		p.agents = slices.DeleteFunc(p.agents, func(a remotemode.PhoneAgent) bool { return a.Tab == tab })
		p.mu.Unlock()
		close(p.exited)
	}
	// the chat fixture's prompts stay, since remote-chat answers one of them more than once
	if p.fixture != fixtureChat {
		switch act.Kind {
		case remotemode.ActionApprove:
			p.settle(remotemode.PhoneWorking, func(a remotemode.PhoneAgent) bool { return a.Tab == tab })
		case remotemode.ActionDeny:
			p.settle(remotemode.PhoneIdle, func(a remotemode.PhoneAgent) bool { return a.Tab == tab })
		}
	}
	return nil
}

// settle leaves the agent the owner just answered in state, with nothing waiting.
func (p *preview) settle(state string, answered func(remotemode.PhoneAgent) bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if i := slices.IndexFunc(p.agents, answered); i >= 0 {
		a := &p.agents[i]
		a.State, a.Since, a.Permission, a.Line = state, time.Now().UnixMilli(), nil, "Read your answer"
	}
}

func (p *preview) waiting(context.Context) (remotemode.WaitingList, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.list, nil
}

func (p *preview) answer(_ context.Context, oref, askID string, answers []baseds.AgentAnswerItem) error {
	p.mu.Lock()
	var took bool
	p.list.Questions, took = without(p.list.Questions, func(q remotemode.WaitingQuestion) bool { return q.ORef == oref && q.AskId == askID })
	p.mu.Unlock()
	if !took || oref == withdrawnORef {
		return remotemode.ErrAskGone
	}
	p.settle(remotemode.PhoneWorking, func(a remotemode.PhoneAgent) bool { return a.ORef == oref })
	p.record("answer", map[string]any{"oref": oref, "askid": askID, "answers": answers})
	return nil
}

func (p *preview) initiative(_ context.Context, id, action string) error {
	p.mu.Lock()
	var took bool
	p.list.Initiatives, took = without(p.list.Initiatives, func(ini remotemode.WaitingInitiative) bool { return ini.Id == id })
	p.mu.Unlock()
	if !took || id == goneInitiative {
		return effortauto.ErrState
	}
	p.record("initiative", map[string]string{"id": id, "action": action})
	return nil
}

// without is items less the ones drop picks, and whether there were any. It is a new array, so a list waiting handed out
// earlier is never changed under its encoder.
func without[T any](items []T, drop func(T) bool) ([]T, bool) {
	kept := slices.DeleteFunc(slices.Clone(items), drop)
	return kept, len(kept) < len(items)
}

func (p *preview) record(what string, v any) {
	data, err := json.Marshal(v)
	if err != nil {
		log.Printf("remotepreview: encode %s: %v", what, err)
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	fmt.Fprintf(p.out, "%s %s %s\n", linePrefix, what, data)
}

// vapidPublic is a real P-256 public key, so the page hands pushManager.subscribe a well-formed one.
func vapidPublic() (string, error) {
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return "", fmt.Errorf("generate vapid key: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()), nil
}

func fixtureState(name string, now time.Time) (remotemode.WaitingList, []fixtureAgent, error) {
	switch name {
	case fixtureEmpty:
		return remotemode.WaitingList{}, nil, nil
	case fixtureChat:
		return remotemode.WaitingList{}, chatAgents(now), nil
	case fixtureMain:
		return mainWaiting(now), mainAgents(now), nil
	case fixtureMore:
		return moreWaiting(now), moreAgents(now), nil
	}
	return remotemode.WaitingList{}, nil, fmt.Errorf("unknown fixture %q: want %s, %s, %s or %s", name, fixtureMain, fixtureMore, fixtureEmpty, fixtureChat)
}

func mainAgents(now time.Time) []fixtureAgent {
	ago := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }
	const generate = "python generate.py --all --out parsers/"
	return []fixtureAgent{
		{transcript: "vault-sync", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-fix-tree-row", Name: "fix-tree-row", Project: "waveterm", Runtime: "pi", ORef: "block:fx-fix-tree-row",
			State: remotemode.PhoneAsking, Since: ago(4 * time.Minute), Line: "Asking a question",
		}},
		{transcript: "phone-chat", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-conductor", Name: "conductor · phone-app", Project: "waveterm", Runtime: "claude",
			State: remotemode.PhoneIdle, Since: ago(9 * time.Minute), Line: "Chunk 3 is with a worker.",
			Initiative: &remotemode.PhoneInitiative{Id: "fx-phone-app", Title: "phone-app"},
		}},
		{transcript: "phone-chat", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-chunk-3-worker", Name: "chunk-3-worker", Project: "waveterm", Runtime: "claude",
			State: remotemode.PhoneWorking, Since: ago(2 * time.Minute), Line: "Running go test ./pkg/remotemode",
			Parent: "fx-conductor",
		}},
		{transcript: "phone-chat", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-remote-rethink", Name: "remote-rethink", Project: "waveterm", Runtime: "claude",
			State: remotemode.PhoneIdle, Since: ago(12 * time.Minute), Line: "Wrote the spec draft. What should the phone list first?",
		}},
		{transcript: "siem-deploy", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-parser-pipeline", Name: "parser-pipeline", Project: "siem", Runtime: "claude",
			State: remotemode.PhonePermission, Since: ago(time.Minute), Line: "Wants to run: " + generate,
			Permission: &remotemode.PermissionAsk{Id: "fx-perm-generate", Kind: "command", Tool: "Bash", Text: generate},
		}},
		{transcript: "phone-chat", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-weekly-report", Name: "weekly-report", Project: "siem", Runtime: "claude",
			State: remotemode.PhoneWorking, Since: ago(3 * time.Minute), Line: "Reading reports/2026-W48.md",
		}},
		{transcript: "vault-sync", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-notes-tidy", Name: "notes-tidy", Project: "obsidian/Work", Runtime: "pi",
			State: remotemode.PhoneIdle, Since: ago(40 * time.Minute), Line: "Moved 14 notes into Archive/2026-11.",
		}},
	}
}

const progressPreview = `phone-app            0 of 7 chunks
[                              ]
No runs yet`

func mainWaiting(now time.Time) remotemode.WaitingList {
	ago := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }
	return remotemode.WaitingList{
		Questions: []remotemode.WaitingQuestion{{
			Key: "ask:block:fx-fix-tree-row", ORef: "block:fx-fix-tree-row", AskId: "fx-ask-progress",
			Source: "fix-tree-row", Project: "waveterm", Runtime: "pi", WaitingSince: ago(4 * time.Minute),
			Questions: []baseds.AgentAskQuestion{{
				Header:   "Progress",
				Question: "Keep the conductor row's progress bar when the initiative has no runs yet?",
				Options: []baseds.AgentAskOption{
					{Label: "Keep it (Recommended)", Description: "The row keeps its height when the first run starts", Preview: progressPreview},
					{Label: "Hide it until a run starts", Description: "The row grows by one line then"},
					{Label: "Show the chunk count instead"},
				},
			}},
		}},
		Initiatives: []remotemode.WaitingInitiative{
			checkIn("fx-phone-app", "phone-app", "waveterm", ago(9*time.Minute), 4, 7),
		},
		Shown: []remotemode.WaitingShown{{
			Key: "run-land-held:fx-run", Kind: jarvis.AttentionRunLandHeld, Title: "transcript-renderer-fixes",
			Project: "waveterm", WaitingSince: ago(22 * time.Minute),
		}},
	}
}

func checkIn(id, title, project string, since int64, from, to int) remotemode.WaitingInitiative {
	return remotemode.WaitingInitiative{
		Key: jarvis.AttentionInitiativeCheckIn + ":" + id, Kind: remotemode.InitiativeCheckIn, Id: id, Title: title, Project: project, WaitingSince: since,
		Line: fmt.Sprintf("%s grew from %d to %d chunks. Keep going?", title, from, to), Note: "Nothing new starts until you answer.",
	}
}

func moreAgents(now time.Time) []fixtureAgent {
	ago := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }
	const restart = "ssh deploy@siem-236 'sudo systemctl restart ingest'"
	return []fixtureAgent{
		{transcript: "siem-deploy", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-siem-deploy", Name: "siem-deploy", Project: "siem", Runtime: "claude",
			State: remotemode.PhonePermission, Since: ago(4 * time.Minute), Line: "Wants to run: " + restart,
			Permission: &remotemode.PermissionAsk{Id: "fx-perm-restart", Kind: "command", Tool: "Bash", Text: restart},
		}},
		{transcript: "siem-deploy", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-ingest-plan", Name: "ingest-plan", Project: "siem", Runtime: "claude",
			State: remotemode.PhonePermission, Since: ago(3 * time.Minute), Line: "Wants its plan approved",
			Permission: &remotemode.PermissionAsk{Id: "fx-perm-plan", Kind: "plan", Tool: "ExitPlanMode", Text: planText},
		}},
		// two prompts at once, which only the desk's terminal tells apart
		{transcript: "siem-deploy", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-two-prompts", Name: "two-prompts", Project: "siem", Runtime: "claude",
			State: remotemode.PhonePermission, Since: ago(2 * time.Minute), Line: "Wants approval · answer it at the desk",
		}},
		{transcript: "phone-chat", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-ingest-conductor", Name: "Conductor: ingest-split", Project: "siem", Runtime: "claude",
			State: remotemode.PhoneIdle, Since: ago(7 * time.Minute), Line: "Waiting for the check-in.",
			Initiative: &remotemode.PhoneInitiative{Id: goneInitiative, Title: "ingest-split"},
		}},
		{transcript: "vault-sync", PhoneAgent: remotemode.PhoneAgent{
			Tab: "fx-vault-conductor", Name: "Conductor: vault-tidy", Project: "arc_vault", Runtime: "pi",
			State: remotemode.PhoneIdle, Since: ago(15 * time.Minute), Line: "Everything landed on main.",
			Initiative: &remotemode.PhoneInitiative{Id: "fx-vault-tidy", Title: "vault-tidy"},
		}},
	}
}

const heldConflict = `merge wave/5d24e7b8 into main: exit status 1
Auto-merging pkg/remotemode/handler.go
CONFLICT (content): Merge conflict in pkg/remotemode/handler.go
Auto-merging scripts/cdp/scenarios.mjs
CONFLICT (content): Merge conflict in scripts/cdp/scenarios.mjs
Automatic merge failed; fix conflicts and then commit the result.`

func moreWaiting(now time.Time) remotemode.WaitingList {
	ago := func(d time.Duration) int64 { return now.Add(-d).UnixMilli() }
	return remotemode.WaitingList{
		Questions: []remotemode.WaitingQuestion{
			{
				Key: "ask:block:fx-push-worker", ORef: "block:fx-push-worker", AskId: "fx-ask-checks",
				Source: "push worker", Project: "waveterm", Runtime: "pi", WaitingSince: ago(26 * time.Minute),
				Questions: []baseds.AgentAskQuestion{
					{
						Header:   "Retry",
						Question: "A push service answered 503. Should the pusher retry it?",
						Options: []baseds.AgentAskOption{
							{Label: "Retry on the next tick", Description: "The note goes out at most 5 s late"},
							{Label: "Drop it", Description: "The owner sees it on the next open instead"},
						},
					},
					{
						Header:      "Checks",
						Question:    "Which checks should the pusher's tests cover?",
						MultiSelect: true,
						Options: []baseds.AgentAskOption{
							{Label: "410 drops the subscription"},
							{Label: "404 drops the subscription"},
							{Label: "No question text in a payload"},
						},
					},
				},
			},
			{
				Key: "ask:" + withdrawnORef, ORef: withdrawnORef, AskId: "fx-ask-withdrawn",
				Source: "docs worker", Project: "waveterm", Runtime: "claude", WaitingSince: ago(2 * time.Minute),
				Questions: []baseds.AgentAskQuestion{{
					Header:   "Guide",
					Question: "Should the setup guide show the Access policy step with screenshots?",
					Options:  []baseds.AgentAskOption{{Label: "Text only"}, {Label: "Text and screenshots"}},
				}},
			},
		},
		Initiatives: []remotemode.WaitingInitiative{
			checkIn(goneInitiative, "ingest-split", "siem", ago(7*time.Minute), 3, 6),
			// its conductor was stopped as idle
			checkIn("fx-parser-rewrite", "parser-rewrite", "siem", ago(11*time.Minute), 5, 10),
			{
				Key: jarvis.AttentionInitiativeDone + ":fx-vault-tidy", Kind: remotemode.InitiativeDone, Id: "fx-vault-tidy", Title: "vault-tidy",
				Project: "arc_vault", WaitingSince: ago(15 * time.Minute),
				Line: "vault-tidy done on main, 5 chunks", Note: "Every note has a home, and the stale ones are in Archive.",
			},
		},
		Shown: []remotemode.WaitingShown{
			{
				Key: "run-land-held:fx-run-merge", Kind: jarvis.AttentionRunLandHeld, Title: "Answer Arc from the phone",
				Project: "waveterm", WaitingSince: ago(48 * time.Minute), Reason: heldConflict,
			},
			{
				Key: "initiative-review:fx-search", Kind: jarvis.AttentionInitiativeReview, Title: "search-index",
				Project: "waveterm", WaitingSince: ago(3*time.Hour + 5*time.Minute), Reason: "done line met. Review the branch and merge.",
			},
			{
				Key: "initiative-held:fx-themes", Kind: jarvis.AttentionInitiativeHeld, Title: "theme-tokens",
				Project: "waveterm", WaitingSince: ago(5 * time.Hour), Reason: "merge held: CONFLICT (content): Merge conflict in frontend/tailwindsetup.css",
			},
		},
	}
}
