// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// tabUpdates records the session:brainstorm each update of a tab told the frontend.
type tabUpdates struct {
	tabId string
	told  []string
}

func (r *tabUpdates) SendEvent(_ string, event wps.WaveEvent) {
	if u, ok := event.Data.(waveobj.WaveObjUpdate); ok && u.OID == r.tabId {
		r.told = append(r.told, u.Obj.(*waveobj.Tab).Meta.GetString(waveobj.MetaKey_SessionBrainstorm, ""))
	}
}

func recordTabUpdates(t *testing.T, tabId string) *tabUpdates {
	t.Helper()
	const route = "kickoffform-test"
	rec := &tabUpdates{tabId: tabId}
	prev := wps.Broker.GetClient()
	wps.Broker.SetClient(rec)
	wps.Broker.Subscribe(route, wps.SubscriptionRequest{Event: wps.Event_WaveObjUpdate, AllScopes: true})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll(route)
		wps.Broker.SetClient(prev)
	})
	return rec
}

// inState puts the seeded initiative in state.
func (s seeded) inState(t *testing.T, state string) {
	t.Helper()
	err := effortstore.Update(context.Background(), s.oid, func(e *waveobj.Effort) error {
		e.Autonomy.State = state
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// formPath is where an agent started in the seeded conductor's folder writes the topic's brainstorm.json.
func (s seeded) formPath(t *testing.T, topic string) string {
	t.Helper()
	return filepath.Join(blockMeta(t, s.blockId).GetString(waveobj.MetaKey_CmdCwd, ""), ".superpowers", "brainstorm", topic, "brainstorm.json")
}

func (s seeded) writeForm(t *testing.T, topic, body string, age time.Duration) {
	t.Helper()
	path := s.formPath(t, topic)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	at := time.Now().Add(-age)
	if err := os.Chtimes(path, at, at); err != nil {
		t.Fatal(err)
	}
}

func setAttached(t *testing.T, tabId, path string) {
	t.Helper()
	oref := waveobj.MakeORef(waveobj.OType_Tab, tabId)
	if _, err := wstore.UpdateObjectMeta(context.Background(), oref, waveobj.MetaMapType{waveobj.MetaKey_SessionBrainstorm: path}, false); err != nil {
		t.Fatal(err)
	}
}

func attached(t *testing.T, tabId string) string {
	t.Helper()
	tab, err := wstore.DBMustGet[*waveobj.Tab](context.Background(), tabId)
	if err != nil {
		t.Fatal(err)
	}
	return tab.Meta.GetString(waveobj.MetaKey_SessionBrainstorm, "")
}

func claudeTurn(t *testing.T, c seeded) {
	t.Helper()
	c.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now())
	c.status(t, baseds.AgentState_Idle, baseds.AgentHook_Stop, time.Now())
}

func TestKickoffFormAttachesAtTheTurnsEnd(t *testing.T) {
	const other = "0b7c1f5e-0000-4000-8000-000000000000"
	// %s is the seeded initiative's oid
	const ours = `{"v":1,"title":"parser","kickoff":{"effort":"%s","landing":null}}`
	const theirs = `{"v":1,"title":"lexer","kickoff":{"effort":"` + other + `"}}`
	type form struct {
		topic, body string
		age         time.Duration
	}
	cases := []struct {
		name  string
		state string
		forms []form
		// attached is the topic the tab names before the turn
		attached string
		turn     func(t *testing.T, c seeded)
		// want is the topic the tab names after it, told whether the frontend heard of it
		want string
		told bool
	}{
		{name: "a claude turn's end", forms: []form{{"now", ours, 0}}, turn: claudeTurn, want: "now", told: true},
		{name: "a pi turn's end, which names no hook", forms: []form{{"now", ours, 0}}, want: "now", told: true,
			turn: func(t *testing.T, c seeded) {
				c.status(t, baseds.AgentState_Working, "", time.Now())
				c.status(t, baseds.AgentState_Idle, "", time.Now())
			}},
		{name: "a file older than the session", forms: []form{{"old", ours, 90 * 24 * time.Hour}}, turn: claudeTurn, want: "old", told: true},
		{name: "the newest of several", forms: []form{{"a", ours, 2 * time.Hour}, {"b", ours, time.Hour}, {"c", ours, 3 * time.Hour}, {"d", theirs, 0}},
			turn: claudeTurn, want: "b", told: true},
		{name: "a newer file than the attached one", forms: []form{{"old", ours, time.Hour}, {"new", ours, 0}}, attached: "old", turn: claudeTurn, want: "new", told: true},
		{name: "the attached file", forms: []form{{"now", ours, 0}}, attached: "now", turn: claudeTurn, want: "now"},
		{name: "past the kickoff", state: waveobj.EffortAuto_Auto, forms: []form{{"now", ours, 0}}, turn: claudeTurn},
		{name: "another initiative's file", forms: []form{{"now", theirs, 0}}, turn: claudeTurn},
		{name: "a brainstorm that is no kickoff", forms: []form{{"now", `{"v":1,"title":"parser"}`, 0}}, turn: claudeTurn},
		{name: "while working", forms: []form{{"now", ours, 0}},
			turn: func(t *testing.T, c seeded) {
				c.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now())
				c.status(t, baseds.AgentState_Working, baseds.AgentHook_PostToolUse, time.Now())
			}},
		{name: "a permission prompt inside the turn", forms: []form{{"now", ours, 0}},
			turn: func(t *testing.T, c seeded) {
				c.status(t, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, time.Now())
				c.status(t, baseds.AgentState_Waiting, baseds.AgentHook_Notification, time.Now())
			}},
		{name: "a claude session's start", forms: []form{{"now", ours, 0}},
			turn: func(t *testing.T, c seeded) {
				c.status(t, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, time.Now())
			}},
		{name: "a pi session's start", forms: []form{{"now", ours, 0}},
			turn: func(t *testing.T, c seeded) { c.status(t, baseds.AgentState_Idle, "", time.Now()) }},
		{name: "the session's exit", forms: []form{{"now", ours, 0}}, turn: func(t *testing.T, c seeded) { c.ended(t) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fake(t)
			c := f.conductor(t, true)
			if tc.state == "" {
				tc.state = waveobj.EffortAuto_Kickoff
			}
			c.inState(t, tc.state)
			for _, form := range tc.forms {
				body := form.body
				if body == ours {
					body = fmt.Sprintf(ours, c.oid)
				}
				c.writeForm(t, form.topic, body, form.age)
			}
			if tc.attached != "" {
				// the window spells the path its own way
				setAttached(t, c.tabId, filepath.ToSlash(c.formPath(t, tc.attached)))
			}
			rec := recordTabUpdates(t, c.tabId)

			tc.turn(t, c)

			want := ""
			if tc.want != "" {
				want = c.formPath(t, tc.want)
			}
			if got := attached(t, c.tabId); filepath.FromSlash(got) != want {
				t.Errorf("the tab names %q, want %q", got, want)
			}
			if told := len(rec.told) == 1 && rec.told[0] == want; told != tc.told || (!tc.told && len(rec.told) != 0) {
				t.Errorf("the frontend was told %q, want told %v", rec.told, tc.told)
			}
		})
	}
}

func TestKickoffFormNeverAttachesToAWorker(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	c.inState(t, waveobj.EffortAuto_Kickoff)
	c.writeForm(t, "now", fmt.Sprintf(`{"kickoff":{"effort":"%s"}}`, c.oid), 0)
	tabId, blockORef := seedTab(t, waveobj.MetaMapType{
		agentworker.MetaParentTab:        c.tabId,
		agentworker.MetaWorkerInitiative: "effort:" + c.oid,
	})
	w := seeded{oid: c.oid, tabId: tabId, blockId: blockORef[len("block:"):]}
	cwd := waveobj.MetaMapType{waveobj.MetaKey_CmdCwd: blockMeta(t, c.blockId).GetString(waveobj.MetaKey_CmdCwd, "")}
	if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Block, w.blockId), cwd, false); err != nil {
		t.Fatal(err)
	}

	claudeTurn(t, w)
	for _, id := range []string{w.tabId, c.tabId} {
		if got := attached(t, id); got != "" {
			t.Errorf("tab %s names %q at a worker's turn end", id, got)
		}
	}
}

func TestKickoffFormThatDoesNotParseIsTriedAgain(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	c.inState(t, waveobj.EffortAuto_Kickoff)
	whole := fmt.Sprintf(`{"kickoff":{"effort":"%s"}}`, c.oid)
	c.writeForm(t, "now", whole[:len(whole)-3], 0)
	claudeTurn(t, c)
	if got := attached(t, c.tabId); got != "" {
		t.Fatalf("attached %q, which does not parse", got)
	}

	c.writeForm(t, "now", whole, 0)
	claudeTurn(t, c)
	if got, want := attached(t, c.tabId), c.formPath(t, "now"); got != want {
		t.Errorf("the tab names %q after the file was mended, want %q", got, want)
	}
}

func TestKickoffWithNoBrainstormFolderLogsNothing(t *testing.T) {
	f := fake(t)
	c := f.conductor(t, true)
	c.inState(t, waveobj.EffortAuto_Kickoff)
	var out bytes.Buffer
	prev := log.Writer()
	log.SetOutput(&out)
	t.Cleanup(func() { log.SetOutput(prev) })

	claudeTurn(t, c)
	if got := attached(t, c.tabId); got != "" || out.Len() != 0 {
		t.Errorf("attached %q, logged %q; want neither", got, out.String())
	}
}
