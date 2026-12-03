// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
)

const (
	handlerTestOrigin = "https://arc.example.com"
	handlerTestVapid  = "BPubKey"
)

type handlerFake struct {
	mu         sync.Mutex
	verifyErr  error
	answerErr  error
	answered   []handlerAnswerBody
	subscribed []PushSubscription
	offCalls   chan struct{}
	agents     []PhoneAgent
	stream     func(ctx context.Context, tab string, sink StreamSink) error
	actErr     error
	acted      []handlerActCall
	waiting    WaitingList
	// initiatives is each press as "<id> <action>"
	initiatives   []string
	initiativeErr error
}

type handlerActCall struct {
	tab string
	act AgentAction
}

func handlerNewFake() *handlerFake {
	return &handlerFake{offCalls: make(chan struct{}, 4)}
}

func (f *handlerFake) handler() http.Handler {
	return NewHandler(Deps{
		Static: fstest.MapFS{
			"index.html":           {Data: []byte("<html>phone</html>")},
			"phone.js":             {Data: []byte("export {}")},
			"manifest.webmanifest": {Data: []byte(`{"name":"Arc"}`)},
			"fonts/a.woff2":        {Data: []byte("not really a font")},
		},
		Verify:      func(*http.Request) error { return f.verifyErr },
		Origin:      handlerTestOrigin,
		VapidPublic: handlerTestVapid,
		Waiting: func(context.Context) (WaitingList, error) {
			return f.waiting, nil
		},
		Answer: func(_ context.Context, oref, askID string, answers []baseds.AgentAnswerItem) error {
			f.mu.Lock()
			defer f.mu.Unlock()
			f.answered = append(f.answered, handlerAnswerBody{ORef: oref, AskId: askID, Answers: answers})
			return f.answerErr
		},
		Off: func(context.Context) error {
			f.offCalls <- struct{}{}
			return nil
		},
		Subscribe: func(_ context.Context, sub PushSubscription) error {
			f.mu.Lock()
			defer f.mu.Unlock()
			f.subscribed = append(f.subscribed, sub)
			return nil
		},
		Agents: func(context.Context) ([]PhoneAgent, error) { return f.agents, nil },
		Stream: func(ctx context.Context, tab string, sink StreamSink) error {
			return f.stream(ctx, tab, sink)
		},
		Act: func(_ context.Context, tab string, act AgentAction) error {
			f.mu.Lock()
			defer f.mu.Unlock()
			f.acted = append(f.acted, handlerActCall{tab, act})
			return f.actErr
		},
		Initiative: func(_ context.Context, effortOID, action string) error {
			f.mu.Lock()
			defer f.mu.Unlock()
			f.initiatives = append(f.initiatives, effortOID+" "+action)
			return f.initiativeErr
		},
	})
}

func handlerDo(t *testing.T, h http.Handler, method, path, body string, hdr map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func handlerPostJSON(t *testing.T, h http.Handler, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	return handlerDo(t, h, http.MethodPost, path, body, map[string]string{"Content-Type": "application/json", "Origin": handlerTestOrigin})
}

const handlerTestAnswer = `{"oref":"block:1","askid":"a1","answers":[{"selectedindexes":[0,2]},{"text":"own words"}]}`

const handlerTestSub = `{"endpoint":"https://push.example.com/sub/1","expirationTime":null,"keys":{"p256dh":"P","auth":"A"}}`

func TestHandlerRefusesEveryRouteWithoutAccess(t *testing.T) {
	f := handlerNewFake()
	f.verifyErr = errors.New("missing header")
	h := f.handler()
	for _, rt := range []struct{ method, path, body string }{
		{http.MethodGet, "/", ""},
		{http.MethodGet, "/index.html", ""},
		{http.MethodGet, "/phone.js", ""},
		{http.MethodGet, "/no-such-file", ""},
		{http.MethodGet, "/api/waiting", ""},
		{http.MethodPost, "/api/answer", handlerTestAnswer},
		{http.MethodPost, "/api/off", "{}"},
		{http.MethodPost, "/api/subscribe", handlerTestSub},
		{http.MethodPost, "/api/initiatives/e1/keepgoing", "{}"},
	} {
		rec := handlerDo(t, h, rt.method, rt.path, rt.body, map[string]string{"Content-Type": "application/json", "Origin": handlerTestOrigin})
		if rec.Code != http.StatusForbidden {
			t.Errorf("%s %s: got %d, want 403", rt.method, rt.path, rec.Code)
		}
		if rec.Body.Len() != 0 {
			t.Errorf("%s %s: 403 body should be bare, got %q", rt.method, rt.path, rec.Body.String())
		}
	}
	if len(f.answered) != 0 || len(f.subscribed) != 0 || len(f.offCalls) != 0 || len(f.initiatives) != 0 {
		t.Fatalf("a refused request reached a dep: %+v", f)
	}
}

func TestHandlerServesStatic(t *testing.T) {
	h := handlerNewFake().handler()
	for path, want := range map[string]string{"/": "<html>phone</html>", "/phone.js": "export {}"} {
		rec := handlerDo(t, h, http.MethodGet, path, "", nil)
		if rec.Code != http.StatusOK || rec.Body.String() != want {
			t.Errorf("GET %s: got %d %q", path, rec.Code, rec.Body.String())
		}
	}
}

func TestHandlerStaticContentTypes(t *testing.T) {
	h := handlerNewFake().handler()
	for path, want := range map[string]string{
		"/manifest.webmanifest": "application/manifest+json",
		"/fonts/a.woff2":        "font/woff2",
		"/phone.js":             "text/javascript; charset=utf-8",
	} {
		rec := handlerDo(t, h, http.MethodGet, path, "", nil)
		if got := rec.Header().Get("Content-Type"); rec.Code != http.StatusOK || got != want {
			t.Errorf("GET %s: got %d %q, want %q", path, rec.Code, got, want)
		}
	}
}

func TestHandlerPostRefusesNonJSON(t *testing.T) {
	f := handlerNewFake()
	h := f.handler()
	for _, path := range []string{"/api/answer", "/api/off", "/api/subscribe"} {
		rec := handlerDo(t, h, http.MethodPost, path, handlerTestAnswer, map[string]string{"Content-Type": "text/plain", "Origin": handlerTestOrigin})
		if rec.Code != http.StatusUnsupportedMediaType {
			t.Errorf("POST %s text/plain: got %d, want 415", path, rec.Code)
		}
	}
	if len(f.answered) != 0 || len(f.offCalls) != 0 {
		t.Fatalf("a non-json post reached a dep")
	}
}

func TestHandlerPostChecksOrigin(t *testing.T) {
	f := handlerNewFake()
	h := f.handler()
	for _, origin := range []string{"https://evil.example", "", "http://arc.example.com", handlerTestOrigin + ".evil.example"} {
		rec := handlerDo(t, h, http.MethodPost, "/api/answer", handlerTestAnswer, map[string]string{"Content-Type": "application/json", "Origin": origin})
		if rec.Code != http.StatusForbidden {
			t.Errorf("origin %q: got %d, want 403", origin, rec.Code)
		}
	}
	if len(f.answered) != 0 {
		t.Fatalf("a cross-origin post reached Answer")
	}
	rec := handlerDo(t, h, http.MethodPost, "/api/answer", handlerTestAnswer, map[string]string{"Content-Type": "application/json; charset=utf-8", "Origin": handlerTestOrigin})
	if rec.Code != http.StatusOK {
		t.Fatalf("own origin: got %d %s", rec.Code, rec.Body.String())
	}
}

func TestHandlerAnswer(t *testing.T) {
	f := handlerNewFake()
	rec := handlerPostJSON(t, f.handler(), "/api/answer", handlerTestAnswer)
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"ok":true}` {
		t.Fatalf("got %d %s", rec.Code, rec.Body.String())
	}
	want := []handlerAnswerBody{{ORef: "block:1", AskId: "a1", Answers: []baseds.AgentAnswerItem{{SelectedIndexes: []int{0, 2}}, {Text: "own words"}}}}
	if !reflect.DeepEqual(f.answered, want) {
		t.Fatalf("Answer got %+v, want %+v", f.answered, want)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control %q", cc)
	}
}

func TestHandlerAnswerGone(t *testing.T) {
	f := handlerNewFake()
	f.answerErr = ErrAskGone
	rec := handlerPostJSON(t, f.handler(), "/api/answer", handlerTestAnswer)
	if rec.Code != http.StatusConflict || strings.TrimSpace(rec.Body.String()) != `{"error":"gone"}` {
		t.Fatalf("got %d %s", rec.Code, rec.Body.String())
	}
}

func TestHandlerAnswerMalformed(t *testing.T) {
	f := handlerNewFake()
	h := f.handler()
	for _, body := range []string{
		`not json`,
		`{"askid":"a1","answers":[{"text":"x"}]}`,
		`{"oref":"block:1","answers":[{"text":"x"}]}`,
		`{"oref":"block:1","askid":"a1","answers":[]}`,
		`{"oref":"block:1","askid":"a1"}`,
	} {
		if rec := handlerPostJSON(t, h, "/api/answer", body); rec.Code != http.StatusBadRequest {
			t.Errorf("body %s: got %d, want 400", body, rec.Code)
		}
	}
	if len(f.answered) != 0 {
		t.Fatalf("a malformed answer reached Answer: %+v", f.answered)
	}
}

func TestHandlerWaiting(t *testing.T) {
	rec := handlerDo(t, handlerNewFake().handler(), http.MethodGet, "/api/waiting", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("got %d", rec.Code)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control %q", cc)
	}
	var got map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if string(got["vapidpublic"]) != `"`+handlerTestVapid+`"` {
		t.Errorf("vapidpublic %s", got["vapidpublic"])
	}
	for _, part := range []string{"projects", "shown"} {
		if string(got[part]) != "[]" {
			t.Errorf("%s should be [] when the list has none, got %s", part, got[part])
		}
	}
}

func TestHandlerOff(t *testing.T) {
	f := handlerNewFake()
	rec := handlerPostJSON(t, f.handler(), "/api/off", "{}")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"ok":true}` {
		t.Fatalf("got %d %s", rec.Code, rec.Body.String())
	}
	select {
	case <-f.offCalls:
	case <-time.After(2 * time.Second):
		t.Fatal("Off was not called")
	}
	select {
	case <-f.offCalls:
		t.Fatal("Off was called twice")
	case <-time.After(50 * time.Millisecond):
	}
}

func TestHandlerSubscribe(t *testing.T) {
	f := handlerNewFake()
	h := f.handler()
	rec := handlerPostJSON(t, h, "/api/subscribe", handlerTestSub)
	if rec.Code != http.StatusOK {
		t.Fatalf("got %d %s", rec.Code, rec.Body.String())
	}
	var want PushSubscription
	want.Endpoint = "https://push.example.com/sub/1"
	want.Keys.P256dh = "P"
	want.Keys.Auth = "A"
	if !reflect.DeepEqual(f.subscribed, []PushSubscription{want}) {
		t.Fatalf("Subscribe got %+v", f.subscribed)
	}
	for _, body := range []string{
		`{"endpoint":"http://push.example.com/x","keys":{"p256dh":"P","auth":"A"}}`,
		`{"endpoint":"https://push.example.com/x","keys":{"auth":"A"}}`,
		`{"keys":{"p256dh":"P","auth":"A"}}`,
	} {
		if rec := handlerPostJSON(t, h, "/api/subscribe", body); rec.Code != http.StatusBadRequest {
			t.Errorf("body %s: got %d, want 400", body, rec.Code)
		}
	}
	if len(f.subscribed) != 1 {
		t.Fatalf("an invalid subscription reached Subscribe: %+v", f.subscribed)
	}
}

func TestWaitingIsTheListByProject(t *testing.T) {
	f := handlerNewFake()
	f.agents = []PhoneAgent{{
		Tab: "tab-a", Name: "siem-deploy", Project: "siem", Runtime: "claude", State: PhonePermission, Since: 5, Line: "Wants to run: ssh", Lead: true,
		Initiative: &PhoneInitiative{Id: "e1", Title: "Deploys"},
		Permission: &PermissionAsk{Id: "p1", Kind: "command", Tool: "Bash", Text: "ssh"},
	}}
	f.waiting.Initiatives = []WaitingInitiative{{Key: "k", Kind: InitiativeCheckIn, Id: "e1", Title: "Deploys", Project: "siem", WaitingSince: 4, Line: "Keep going?", Note: "n"}}
	rec := handlerDo(t, f.handler(), http.MethodGet, "/api/waiting", "", nil)
	var got map[string]json.RawMessage
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &got) != nil {
		t.Fatalf("GET /api/waiting = %d %s", rec.Code, rec.Body.String())
	}
	want := `[{"name":"siem","rows":[{"name":"siem-deploy","runtime":"claude","state":"permission","since":5,"waiting":true,` +
		`"agent":{"tab":"tab-a","name":"siem-deploy","project":"siem","runtime":"claude","state":"permission","since":5,"line":"Wants to run: ssh",` +
		`"lead":true,"initiative":{"id":"e1","title":"Deploys"},"permission":{"id":"p1","kind":"command","tool":"Bash","text":"ssh"}},` +
		`"initiative":{"key":"k","kind":"check-in","id":"e1","title":"Deploys","project":"siem","waitingsince":4,"line":"Keep going?","note":"n"}}]}]`
	if string(got["projects"]) != want {
		t.Errorf("projects = %s\nwant %s", got["projects"], want)
	}
}

func TestInitiativeActions(t *testing.T) {
	f := handlerNewFake()
	h := f.handler()
	for _, action := range []string{"keepgoing", "stop", "ack"} {
		path := "/api/initiatives/e1/" + action
		if rec := handlerPostJSON(t, h, path, "{}"); rec.Code != http.StatusOK {
			t.Errorf("POST %s: got %d %s", path, rec.Code, rec.Body.String())
		}
		if rec := handlerDo(t, h, http.MethodPost, path, "{}", map[string]string{"Content-Type": "application/json"}); rec.Code != http.StatusForbidden {
			t.Errorf("POST %s without Origin: got %d, want 403", path, rec.Code)
		}
		if rec := handlerDo(t, h, http.MethodPost, path, "a=b", map[string]string{"Content-Type": "text/plain", "Origin": handlerTestOrigin}); rec.Code != http.StatusUnsupportedMediaType {
			t.Errorf("POST %s as text: got %d, want 415", path, rec.Code)
		}
	}
	for _, action := range []string{"pause", "resume", "start", "handoff", "finish", "merge", ""} {
		handlerPostJSON(t, h, "/api/initiatives/e1/"+action, "{}")
	}
	if want := []string{"e1 keepgoing", "e1 stop", "e1 ack"}; !slices.Equal(f.initiatives, want) {
		t.Fatalf("Initiative got %q, want %q", f.initiatives, want)
	}
	for err, want := range map[error]int{
		fmt.Errorf("%w: cannot stop an initiative that is auto", effortauto.ErrState): http.StatusConflict,
		errors.New("starting a new conductor: no window"):                             http.StatusInternalServerError,
	} {
		f.initiativeErr = err
		if rec := handlerPostJSON(t, h, "/api/initiatives/e1/stop", "{}"); rec.Code != want {
			t.Errorf("%v: got %d, want %d", err, rec.Code, want)
		}
	}
}

// handlerSSEEvent is one SSE frame; a comment frame has only comment set.
type handlerSSEEvent struct{ name, data, comment string }

func handlerReadEvent(br *bufio.Reader) (handlerSSEEvent, error) {
	var ev handlerSSEEvent
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return ev, err
		}
		line = strings.TrimSuffix(line, "\n")
		switch {
		case line == "":
			return ev, nil
		case strings.HasPrefix(line, ":"):
			ev.comment = strings.TrimSpace(line[1:])
		case strings.HasPrefix(line, "event: "):
			ev.name = line[len("event: "):]
		case strings.HasPrefix(line, "data: "):
			ev.data = line[len("data: "):]
		}
	}
}

func handlerOpenStream(t *testing.T, h http.Handler, tab string) (*http.Response, *bufio.Reader) {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	resp, err := http.Get(srv.URL + "/api/agents/" + tab + "/stream")
	if err != nil {
		t.Fatalf("open stream: %v", err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return resp, bufio.NewReader(resp.Body)
}

func TestStreamFramesAgentLinesAndEnded(t *testing.T) {
	f := handlerNewFake()
	var gotTab string
	f.stream = func(_ context.Context, tab string, sink StreamSink) error {
		gotTab = tab
		if err := sink.Agent(PhoneAgent{Tab: tab, Name: "phone-chat", State: PhoneWorking}); err != nil {
			return err
		}
		if err := sink.Lines([]string{`{"type":"user"}`, `{"type":"assistant"}`}, true); err != nil {
			return err
		}
		if err := sink.Lines(nil, false); err != nil {
			return err
		}
		return ErrExited
	}
	resp, br := handlerOpenStream(t, f.handler(), "tab-a")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	for k, want := range map[string]string{"Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no"} {
		if got := resp.Header.Get(k); got != want {
			t.Errorf("header %s = %q, want %q", k, got, want)
		}
	}
	want := []handlerSSEEvent{
		{name: "agent", data: `{"tab":"tab-a","name":"phone-chat","project":"","runtime":"","state":"working","since":0,"line":""}`},
		{name: "lines", data: `{"lines":["{\"type\":\"user\"}","{\"type\":\"assistant\"}"],"cut":true}`},
		{name: "lines", data: `{"lines":[]}`},
		{name: "ended", data: `{"reason":"exited"}`},
	}
	for i, w := range want {
		ev, err := handlerReadEvent(br)
		if err != nil || ev != w {
			t.Fatalf("event %d = %+v (err %v), want %+v", i, ev, err, w)
		}
	}
	if _, err := handlerReadEvent(br); !errors.Is(err, io.EOF) {
		t.Errorf("the stream must close after ended, got %v", err)
	}
	if gotTab != "tab-a" {
		t.Errorf("Stream got tab %q", gotTab)
	}
}

func TestStreamHeartbeat(t *testing.T) {
	prev := remoteStreamHeartbeat
	remoteStreamHeartbeat = 50 * time.Millisecond
	t.Cleanup(func() { remoteStreamHeartbeat = prev })
	f := handlerNewFake()
	returned := make(chan error, 1)
	f.stream = func(ctx context.Context, _ string, _ StreamSink) error {
		<-ctx.Done()
		returned <- nil
		return nil
	}
	resp, br := handlerOpenStream(t, f.handler(), "tab-a")
	ev, err := handlerReadEvent(br)
	if err != nil || ev != (handlerSSEEvent{comment: "ping"}) {
		t.Fatalf("first frame = %+v (err %v), want a ping comment", ev, err)
	}
	resp.Body.Close()
	select {
	case <-returned:
	case <-time.After(remoteTestTimeout):
		t.Fatal("Stream did not end when the phone disconnected")
	}
}

func TestStreamGoneIsOneEndedEvent(t *testing.T) {
	f := handlerNewFake()
	f.stream = func(context.Context, string, StreamSink) error { return ErrExited }
	resp, br := handlerOpenStream(t, f.handler(), "tab-a")
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("a gone tab must still answer 200 so EventSource can read why, got %d", resp.StatusCode)
	}
	ev, err := handlerReadEvent(br)
	if err != nil || ev != (handlerSSEEvent{name: "ended", data: `{"reason":"exited"}`}) {
		t.Fatalf("event = %+v (err %v), want one ended exited", ev, err)
	}
	if _, err := handlerReadEvent(br); !errors.Is(err, io.EOF) {
		t.Errorf("want EOF after the one ended event, got %v", err)
	}
}

var handlerAgentPosts = []string{
	"/api/agents/tab-a/send",
	"/api/agents/tab-a/stop",
	"/api/agents/tab-a/approve",
	"/api/agents/tab-a/deny",
}

func TestAgentPostsNeedOriginAndJSON(t *testing.T) {
	f := handlerNewFake()
	h := f.handler()
	const body = `{"text":"hi"}`
	for _, path := range handlerAgentPosts {
		if rec := handlerDo(t, h, http.MethodPost, path, body, map[string]string{"Content-Type": "application/json"}); rec.Code != http.StatusForbidden {
			t.Errorf("POST %s without Origin: got %d, want 403", path, rec.Code)
		}
		form := map[string]string{"Content-Type": "application/x-www-form-urlencoded", "Origin": handlerTestOrigin}
		if rec := handlerDo(t, h, http.MethodPost, path, "text=hi", form); rec.Code != http.StatusUnsupportedMediaType {
			t.Errorf("POST %s as a form: got %d, want 415", path, rec.Code)
		}
	}
	if len(f.acted) != 0 {
		t.Fatalf("a refused post reached Act: %+v", f.acted)
	}
}

func TestActStatusCodes(t *testing.T) {
	f := handlerNewFake()
	h := f.handler()

	if rec := handlerPostJSON(t, h, "/api/agents/tab-a/send", `{"text":"  run the tests\n"}`); rec.Code != http.StatusOK {
		t.Fatalf("ok send: got %d %s", rec.Code, rec.Body.String())
	}
	handlerPostJSON(t, h, "/api/agents/tab-a/stop", `{}`)
	handlerPostJSON(t, h, "/api/agents/tab-a/approve", `{"permid":"p1"}`)
	handlerPostJSON(t, h, "/api/agents/tab-a/deny", `{"permid":"p1","text":"use staging"}`)
	want := []handlerActCall{
		{"tab-a", AgentAction{Kind: ActionSend, Text: "run the tests"}},
		{"tab-a", AgentAction{Kind: ActionStop}},
		{"tab-a", AgentAction{Kind: ActionApprove, PermId: "p1"}},
		{"tab-a", AgentAction{Kind: ActionDeny, PermId: "p1", Text: "use staging"}},
	}
	if !reflect.DeepEqual(f.acted, want) {
		t.Fatalf("Act got %+v, want %+v", f.acted, want)
	}

	for _, body := range []string{`{"text":"   "}`, `{}`, `not json`} {
		if rec := handlerPostJSON(t, h, "/api/agents/tab-a/send", body); rec.Code != http.StatusBadRequest {
			t.Errorf("send %s: got %d, want 400", body, rec.Code)
		}
	}
	for _, kind := range []string{ActionApprove, ActionDeny} {
		if rec := handlerPostJSON(t, h, "/api/agents/tab-a/"+kind, `{"text":"no"}`); rec.Code != http.StatusBadRequest {
			t.Errorf("%s that names no prompt: got %d, want 400", kind, rec.Code)
		}
	}
	if len(f.acted) != len(want) {
		t.Fatalf("a refused post reached Act: %+v", f.acted[len(want):])
	}

	f.actErr = fmt.Errorf("%w: it is working", ErrWrongState)
	if rec := handlerPostJSON(t, h, "/api/agents/tab-a/approve", `{"permid":"p1"}`); rec.Code != http.StatusConflict {
		t.Errorf("wrong state: got %d %s, want 409", rec.Code, rec.Body.String())
	}

	f.actErr = ErrExited
	for _, path := range handlerAgentPosts {
		rec := handlerPostJSON(t, h, path, `{"text":"hi","permid":"p1"}`)
		if rec.Code != http.StatusGone || strings.TrimSpace(rec.Body.String()) != `{"error":"gone","reason":"exited"}` {
			t.Errorf("POST %s gone: got %d %s, want 410 with the reason", path, rec.Code, rec.Body.String())
		}
	}
}
