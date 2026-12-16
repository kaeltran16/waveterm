// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/brainstormcheck"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// said is one record of a worker's session, written as the harness writes it.
type said struct{ how, text string }

const (
	typed       = "typed"
	viaMod      = "sent through Arc's mod" // claude only: pi records it as typed
	typedMidRun = "typed mid-turn"
	askAnswered = "answered the ask tool"
)

// sayer appends records to one worker's transcript, each a second after the last.
type sayer struct {
	path, harness, lastId string
	at                    time.Time
}

// newSayer gives the worker a transcript of its harness that opens with its brief.
func newSayer(t *testing.T, tabId, blockId, harness, brief string, at time.Time) *sayer {
	t.Helper()
	oref := waveobj.MakeORef(waveobj.OType_Tab, tabId)
	if _, err := wstore.UpdateObjectMeta(context.Background(), oref, waveobj.MetaMapType{metaTabHarness: harness}, false); err != nil {
		t.Fatal(err)
	}
	s := &sayer{path: workerTranscript(t, blockId), harness: harness, at: at}
	if harness == "pi" {
		appendLine(t, s.path, `{"type":"session","version":3,"id":"s1","timestamp":"2026-12-15T06:00:00Z","cwd":"C:\\repo"}`)
	}
	s.say(t, said{typed, brief})
	return s
}

func quoteJSON(t *testing.T, s string) string {
	t.Helper()
	b, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func (s *sayer) say(t *testing.T, m said) {
	t.Helper()
	s.at = s.at.Add(time.Second)
	at, text := s.at.UTC().Format(time.RFC3339Nano), quoteJSON(t, m.text)
	if s.harness == "pi" {
		msg := `{"role":"user","content":` + text + `}`
		if m.how == askAnswered {
			msg = `{"role":"toolResult","toolName":"ask_user_question","content":[],"details":{"cancelled":false,"answers":[{"answer":` + text + `}]}}`
		}
		id, parent := uuid.NewString(), "null"
		if s.lastId != "" {
			parent = `"` + s.lastId + `"`
		}
		s.lastId = id
		appendLine(t, s.path, fmt.Sprintf(`{"type":"message","id":%q,"parentId":%s,"timestamp":%q,"message":%s}`, id, parent, at, msg))
		return
	}
	rec := map[string]string{
		typed:       `"type":"user","origin":{"kind":"human"},"message":{"role":"user","content":` + text + `}`,
		viaMod:      `"type":"user","origin":{"kind":"plugin","name":"arc","asUser":true},"message":{"role":"user","content":` + text + `}`,
		typedMidRun: `"type":"attachment","attachment":{"type":"queued_command","commandMode":"prompt","origin":{"kind":"human"},"prompt":` + text + `}`,
		askAnswered: `"type":"user","toolUseResult":{"questions":[{"question":"q"}],"answers":{"q":` + text + `}},"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"answered"}]}`,
	}[m.how]
	appendLine(t, s.path, fmt.Sprintf(`{"timestamp":%q,%s}`, at, rec))
}

// turn runs one whole turn of the worker, opened by what is said in it.
func (f *lifeFakes) turn(t *testing.T, blockId string, s *sayer, msgs ...said) {
	t.Helper()
	f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	for _, m := range msgs {
		s.say(t, m)
	}
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)
}

func stampConductors(t *testing.T, tabId string) {
	t.Helper()
	oref := waveobj.MakeORef(waveobj.OType_Tab, tabId)
	if _, err := wstore.UpdateObjectMeta(context.Background(), oref, waveobj.MetaMapType{MetaWorkerInitiative: "effort:eff-1"}, false); err != nil {
		t.Fatal(err)
	}
}

// makeResumable gives a worker's block what its launch records for a resume.
func makeResumable(t *testing.T, blockId string) {
	t.Helper()
	launched := waveobj.MetaMapType{MetaSessionId: "sess-1", "agent:baseargs": []string{}, waveobj.MetaKey_CmdCwd: t.TempDir()}
	if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Block, blockId), launched, false); err != nil {
		t.Fatal(err)
	}
}

// restartArc drops what this process remembers of the workers' turns, as a restart of wavesrv does.
func restartArc() {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	clear(openTurns)
	clear(endedTurns)
	clear(lastTurns)
	clear(standingBy)
	clear(standByTold)
	clear(absorbExit)
}

func longPrompt(t *testing.T, text string) string {
	t.Helper()
	pointer, err := jarvis.LaunchPrompt(text+strings.Repeat(" and more", 4000), "")
	if err != nil {
		t.Fatal(err)
	}
	if pointer == text || len(pointer) > 1000 {
		t.Fatalf("a long prompt was not moved to a file: %d characters", len(pointer))
	}
	return pointer
}

// a notice quotes what the user told the worker, however it reached the session, and none of what Arc or an agent sent
func TestNoticeQuotesWhatTheUserToldTheWorker(t *testing.T) {
	const brief = "Fix the parser"
	cases := []struct {
		name  string
		brief func(t *testing.T) string // nil for the inline one
		msgs  func(t *testing.T, tabId string) []said
		want  []string
	}{
		{"nothing but the brief", nil, nil, nil},
		{"nothing but a brief moved to a file", func(t *testing.T) string { return longPrompt(t, brief) }, nil, nil},
		{"a typed message", nil, func(*testing.T, string) []said { return []said{{typed, "use the\nshared chip"}} }, []string{"use the shared chip"}},
		{"two messages", nil, func(*testing.T, string) []said {
			return []said{{typed, "use the shared chip"}, {typed, "keep the header"}}
		}, []string{"use the shared chip", "keep the header"}},
		{"one typed mid-turn", nil, func(*testing.T, string) []said { return []said{{typedMidRun, "use hi instead"}} }, []string{"use hi instead"}},
		{"an answer to its ask", nil, func(*testing.T, string) []said { return []said{{askAnswered, "LRU"}} }, []string{"LRU"}},
		{"a press in the brainstorm pane", nil, func(*testing.T, string) []said { return []said{{viaMod, "brainstorm: confirm every guess"}} }, []string{"brainstorm: confirm every guess"}},
		{"a message too long to resume with", nil, func(t *testing.T, _ string) []said { return []said{{typed, longPrompt(t, "use the shared chip")}} }, []string{"use the shared chip and more"}},
		{"an agent's message", nil, func(*testing.T, string) []said { return []said{{typed, agentmsg.Envelope("lead", "tab-9", "rebase")}} }, nil},
		{"an agent's message too long to resume with", nil, func(t *testing.T, _ string) []said {
			return []said{{typed, longPrompt(t, agentmsg.Envelope("lead", "tab-9", "rebase"))}}
		}, nil},
		{"a builder check's line", nil, func(*testing.T, string) []said {
			return []said{{viaMod, brainstormcheck.Line(`C:\r\builder-check.md`)}}
		}, nil},
		{"a judge's lines", nil, func(*testing.T, string) []said {
			return []said{{viaMod, brainstormcheck.JudgedLine(`C:\r\judge.json`)}, {typed, brainstormcheck.JudgeFailedLine("it wrote no verdict")}}
		}, nil},
		{"a job's end line", nil, func(t *testing.T, tabId string) []said {
			return []said{{viaMod, endedJob(t, tabId, "").Line}}
		}, nil},
		{"the restart nudge", nil, func(*testing.T, string) []said { return []said{{typed, jarvis.ResumeNudge}} }, nil},
	}
	for _, harness := range []string{"claude", "pi"} {
		for _, c := range cases {
			t.Run(harness+": "+c.name, func(t *testing.T) {
				f := fakeLife(t)
				parentTab, parentBlock := f.agent(t, "", false)
				workerTab, workerBlock := f.agent(t, parentTab, true)
				opening := brief
				if c.brief != nil {
					opening = c.brief(t)
				}
				s := newSayer(t, workerTab, workerBlock, harness, opening, f.now)
				var msgs []said
				if c.msgs != nil {
					msgs = c.msgs(t, workerTab)
				}

				f.turn(t, workerBlock, s, msgs...)

				got := f.deliveredTo(parentBlock)
				if len(got) != 1 {
					t.Fatalf("delivered %q, want one notice", got)
				}
				if c.want == nil {
					if plain := agentmsg.WorkerNotice("", workerTab, nil); got[0] != plain {
						t.Fatalf("notice %q, want the one with no words, %q", got[0], plain)
					}
					return
				}
				if strings.Contains(got[0], brief) {
					t.Errorf("notice %q quotes the brief", got[0])
				}
				for _, w := range c.want {
					if !strings.Contains(got[0], w) {
						t.Errorf("notice %q does not quote %q", got[0], w)
					}
				}
			})
		}
	}
}

// a worker that asked in plain text has sent its notice by the time the user answers, so a conductor, which answers its
// workers itself, hears of every turn the user opened or typed in
func TestUsersTurnOwesOnlyAConductorANotice(t *testing.T) {
	fromUser := said{typed, "keep the old name"}
	fromAgent := said{typed, agentmsg.Envelope("peer", "tab-9", "fyi")}
	// where the worker's parent is: its tab open, or gone with an initiative that takes its notices or no longer does
	const open, goneTaken, goneSettled = "open", "gone", "gone, the initiative finished"
	cases := []struct {
		name       string
		conductors bool
		msgs       []said
		crash      bool
		want       func(workerTab string) []string
		parent     string
	}{
		{"a conductor's worker", true, []said{fromUser}, false, func(w string) []string {
			return []string{agentmsg.WorkerNotice("", w, []string{"keep the old name"})}
		}, open},
		{"a conductor's worker, typed into a turn an agent opened", true, []said{fromAgent, {typedMidRun, "keep the old name"}}, false, func(w string) []string {
			return []string{agentmsg.WorkerNotice("", w, []string{"keep the old name"})}
		}, open},
		{"a conductor's worker whose process exits in the turn", true, []said{fromUser}, true, func(w string) []string {
			return []string{agentmsg.WorkerExitNotice("", w, []string{"keep the old name"})}
		}, open},
		{"another agent's worker", false, []said{fromUser}, false, func(string) []string { return nil }, open},
		{"a conductor's worker in a turn an agent opened", true, []said{fromAgent}, false, func(string) []string { return nil }, open},
		{"a conductor's worker after the conductor's close", true, []said{fromUser}, false, func(w string) []string {
			return []string{agentmsg.WorkerNotice("", w, []string{"keep the old name"})}
		}, goneTaken},
		{"a conductor's worker after the close of a finished initiative", true, []said{fromUser}, false, func(string) []string { return nil }, goneSettled},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fakeLife(t)
			in := fakeInitiative(t, c.parent == goneTaken)
			parentTab, parentBlock := f.agent(t, "", false)
			workerTab, workerBlock := f.agent(t, parentTab, false)
			if c.conductors {
				stampConductors(t, workerTab)
			}
			s := newSayer(t, workerTab, workerBlock, "claude", "Fix the parser", f.now)
			if c.parent != open {
				f.closeTab(t, parentTab)
			}

			if c.crash {
				f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
				for _, m := range c.msgs {
					s.say(t, m)
				}
				f.running[workerBlock] = false
				jarvis.AgentExitHook(context.Background(), workerTab, workerBlock)
			} else {
				f.turn(t, workerBlock, s, c.msgs...)
			}

			got := f.deliveredTo(parentBlock)
			if c.parent != open {
				got = in.owed
			}
			if want := c.want(workerTab); !slices.Equal(got, want) {
				t.Errorf("delivered %q, want %q", got, want)
			}
			if blockMeta(t, workerBlock).GetBool(MetaNoticeOwed, false) {
				t.Error("a notice is still owed")
			}
			if _, _, marked := orphanMark(t, workerTab); marked {
				t.Error("a worker that owes only the user's turn was marked orphaned")
			}
		})
	}
}

func TestUsersWordsAreQuotedOnceAcrossNotices(t *testing.T) {
	ctx := context.Background()
	owe := func(t *testing.T, blockId string) {
		t.Helper()
		if err := SetNoticeOwed(ctx, blockId, true); err != nil {
			t.Fatal(err)
		}
		// the parent's message resumed it
		if err := setBlockMeta(ctx, blockId, waveobj.MetaKey_Controller, "cmd"); err != nil {
			t.Fatal(err)
		}
	}
	fromParent := said{typed, agentmsg.Envelope("lead", "tab-9", "go on")}

	t.Run("the next turn's notice, after a restart of Arc", func(t *testing.T) {
		f := fakeLife(t)
		parentTab, parentBlock := f.agent(t, "", false)
		workerTab, workerBlock := f.agent(t, parentTab, true)
		s := newSayer(t, workerTab, workerBlock, "claude", "Fix the parser", f.now)
		f.turn(t, workerBlock, s, said{typed, "first"})
		restartArc()
		owe(t, workerBlock)
		f.turn(t, workerBlock, s, fromParent)
		owe(t, workerBlock)
		f.turn(t, workerBlock, s, fromParent, said{typed, "second"})

		want := []string{
			agentmsg.WorkerNotice("", workerTab, []string{"first"}),
			agentmsg.WorkerNotice("", workerTab, nil),
			agentmsg.WorkerNotice("", workerTab, []string{"second"}),
		}
		if got := f.deliveredTo(parentBlock); !slices.Equal(got, want) {
			t.Errorf("delivered %q, want %q", got, want)
		}
	})

	t.Run("a held notice carries them when it goes out, also after a restart of Arc", func(t *testing.T) {
		f := fakeLife(t)
		parentTab, parentBlock := f.agent(t, "", false)
		workerTab, workerBlock := f.agent(t, parentTab, true)
		s := newSayer(t, workerTab, workerBlock, "claude", "Fix the parser", f.now)
		stampConductors(t, workerTab)
		makeResumable(t, workerBlock)
		f.running[parentBlock] = false
		f.turn(t, workerBlock, s, said{typed, "first"})
		restartArc()
		isolateGate(t)
		starts := stubStart(t, nil)
		ResumeWorkersAtBoot(ctx)
		for _, started := range *starts {
			memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: started.blockId})
		}
		if slices.Contains(*starts, startCall{workerTab, workerBlock}) {
			t.Error("the boot resumed a worker whose finished turn's notice is held")
		}
		f.running[parentBlock] = true
		f.report(t, parentBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
		owe(t, workerBlock)
		f.turn(t, workerBlock, s, fromParent)

		want := []string{agentmsg.WorkerNotice("", workerTab, []string{"first"}), agentmsg.WorkerNotice("", workerTab, nil)}
		if got := f.deliveredTo(parentBlock); !slices.Equal(got, want) {
			t.Errorf("delivered %q, want %q", got, want)
		}
	})

	// the held notice says what the user told it, and the turn those words opened still has an end to tell of
	t.Run("a held notice that goes out in the user's turn", func(t *testing.T) {
		f := fakeLife(t)
		parentTab, parentBlock := f.agent(t, "", false)
		workerTab, workerBlock := f.agent(t, parentTab, true)
		stampConductors(t, workerTab)
		s := newSayer(t, workerTab, workerBlock, "claude", "Fix the parser", f.now)
		f.running[parentBlock] = false
		f.turn(t, workerBlock, s)
		f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
		s.say(t, said{typed, "keep the old name"})
		f.running[parentBlock] = true
		f.report(t, parentBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
		f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

		want := []string{agentmsg.WorkerNotice("", workerTab, []string{"keep the old name"}), agentmsg.WorkerNotice("", workerTab, nil)}
		if got := f.deliveredTo(parentBlock); !slices.Equal(got, want) {
			t.Errorf("delivered %q, want %q", got, want)
		}
	})

	t.Run("a stand-by notice, then the usual one", func(t *testing.T) {
		f := fakeLife(t)
		parentTab, parentBlock := f.agent(t, "", false)
		workerTab, workerBlock := f.agent(t, parentTab, true)
		s := newSayer(t, workerTab, workerBlock, "claude", "Fix the parser", f.now)
		appendShellTask(t, s.path, "b1")
		f.turn(t, workerBlock, s, said{typed, "first"})
		f.now = f.now.Add(orchestrate.WorkerCacheTTL)
		sweepIdle(ctx)
		appendShellTaskEnd(t, s.path, "b1")
		f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

		want := []string{agentmsg.WorkerStandingByNotice("", workerTab, []string{"first"}), agentmsg.WorkerNotice("", workerTab, nil)}
		if got := f.deliveredTo(parentBlock); !slices.Equal(got, want) {
			t.Errorf("delivered %q, want %q", got, want)
		}
	})
}

// a restart that cuts off a turn the user opened on a conductor's worker resumes it as it does the parent's turn, so the
// conductor still hears what the user said
func TestBootResumesAConductorsWorkerCutOffInTheUsersTurn(t *testing.T) {
	for _, conductors := range []bool{true, false} {
		t.Run(fmt.Sprintf("a conductor's worker: %v", conductors), func(t *testing.T) {
			isolateGate(t)
			f := fakeLife(t)
			starts := stubStart(t, nil)
			parentTab, parentBlock := f.agent(t, "", false)
			workerTab, workerBlock := f.agent(t, parentTab, false)
			if conductors {
				stampConductors(t, workerTab)
			}
			makeResumable(t, workerBlock)
			t.Cleanup(func() {
				for _, s := range *starts {
					memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: s.blockId})
				}
			})
			s := newSayer(t, workerTab, workerBlock, "claude", "Fix the parser", f.now)
			s.say(t, said{typed, "keep the old name"})
			restartArc()

			ResumeWorkersAtBoot(context.Background())

			if got := slices.Contains(*starts, startCall{workerTab, workerBlock}); got != conductors {
				t.Fatalf("resumed = %v, want %v", got, conductors)
			}
			if !conductors {
				return
			}
			f.turn(t, workerBlock, s, said{typed, jarvis.ResumeNudge})
			want := []string{agentmsg.WorkerNotice("", workerTab, []string{"keep the old name"})}
			if got := f.deliveredTo(parentBlock); !slices.Equal(got, want) {
				t.Errorf("delivered %q, want %q", got, want)
			}
		})
	}
}
