// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
)

// ErrAskGone means the ask the phone answered was answered or withdrawn meanwhile.
var ErrAskGone = errors.New("ask is gone")

// a push subscription or an answer is a few KB at most
const handlerMaxBody = 64 << 10

const handlerJSONType = "application/json"

// go's mime table has neither and the windows registry rarely does, so without these the manifest
// is sniffed as text/plain and a font's type depends on the machine
var handlerStaticTypes = map[string]string{
	".webmanifest": "application/manifest+json",
	".woff2":       "font/woff2",
}

// Deps is everything the phone handler calls out to, so it can be tested and previewed with fakes.
type Deps struct {
	Static fs.FS
	Verify func(*http.Request) error
	// Origin is the only Origin a POST may carry: https://<hostname>.
	Origin      string
	VapidPublic string
	Waiting     func(context.Context) (WaitingList, error)
	Answer      func(ctx context.Context, oref, askID string, answers []baseds.AgentAnswerItem) error
	Off         func(context.Context) error
	Subscribe   func(context.Context, PushSubscription) error
	Agents      func(context.Context) ([]PhoneAgent, error)
	// Stream returns ErrExited when the agent is gone, and nil when ctx ends
	Stream func(ctx context.Context, tab string, sink StreamSink) error
	// Act returns ErrExited for a tab with no live agent, and wraps ErrWrongState
	Act func(ctx context.Context, tab string, act AgentAction) error
	// Initiative wraps effortauto.ErrState for an action the initiative no longer takes
	Initiative func(ctx context.Context, effortOID, action string) error
}

// keeps an open stream under cloudflared's 100 s idle cut; a var so tests can shorten it
var remoteStreamHeartbeat = 25 * time.Second

// why a chat ends; turning remote mode off closes the page instead
const handlerExited = "exited"

type handlerActBody struct {
	Text   string `json:"text"`
	PermId string `json:"permid"`
}

type handlerAnswerBody struct {
	ORef    string                   `json:"oref"`
	AskId   string                   `json:"askid"`
	Answers []baseds.AgentAnswerItem `json:"answers"`
}

// NewHandler serves the phone page and its API. Every request, static files included, passes Verify
// first; a POST must also be JSON from the phone's own origin, since Cloudflare adds the Access token to
// any request carrying the owner's cookie, a cross-site form post included.
func NewHandler(d Deps) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/waiting", d.handleWaiting)
	mux.Handle("POST /api/answer", d.handlerPost(d.handleAnswer))
	mux.Handle("POST /api/off", d.handlerPost(d.handleOff))
	mux.Handle("POST /api/subscribe", d.handlerPost(d.handleSubscribe))
	mux.HandleFunc("GET /api/agents/{tab}/stream", d.handleStream)
	for _, kind := range []string{ActionSend, ActionStop, ActionApprove, ActionDeny} {
		mux.Handle("POST /api/agents/{tab}/"+kind, d.handlerPost(d.handleAct(kind)))
	}
	for _, action := range []string{effortauto.Action_KeepGoing, effortauto.Action_Stop, effortauto.Action_Ack} {
		mux.Handle("POST /api/initiatives/{id}/"+action, d.handlerPost(d.handleInitiative(action)))
	}
	static := http.FileServerFS(d.Static)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if ct, ok := handlerStaticTypes[path.Ext(r.URL.Path)]; ok {
			w.Header().Set("Content-Type", ct)
		}
		static.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := d.Verify(r); err != nil {
			log.Printf("remote mode: refused %s %s: %v\n", r.Method, r.URL.Path, err)
			w.WriteHeader(http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (d Deps) handlerPost(next http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); origin != d.Origin {
			log.Printf("remote mode: refused %s %s: origin %q\n", r.Method, r.URL.Path, origin)
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mt != handlerJSONType {
			handlerWriteJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error": "content type must be " + handlerJSONType})
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, handlerMaxBody)
		next(w, r)
	})
}

func (d Deps) handleWaiting(w http.ResponseWriter, r *http.Request) {
	waiting, err := d.Waiting(r.Context())
	if err != nil {
		log.Printf("remote mode: waiting list: %v\n", err)
		handlerWriteJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	agents, err := d.Agents(r.Context())
	if err != nil {
		log.Printf("remote mode: agent list: %v\n", err)
		handlerWriteJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	list := BuildList(waiting, agents)
	list.VapidPublic = d.VapidPublic
	handlerWriteJSON(w, http.StatusOK, list)
}

// sseSink writes SSE frames; the stream's goroutines and the heartbeat share it.
type sseSink struct {
	mu sync.Mutex
	w  http.ResponseWriter
	rc *http.ResponseController
}

func (s *sseSink) Agent(a PhoneAgent) error { return s.event("agent", a) }

func (s *sseSink) Lines(lines []string, cut bool) error {
	if lines == nil {
		lines = []string{}
	}
	return s.event("lines", struct {
		Lines []string `json:"lines"`
		Cut   bool     `json:"cut,omitempty"`
	}{lines, cut})
}

// event's data is one line: json.Marshal escapes every newline
func (s *sseSink) event(name string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return fmt.Errorf("encode %s event: %w", name, err)
	}
	return s.write("event: " + name + "\ndata: " + string(data) + "\n\n")
}

func (s *sseSink) write(frame string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := io.WriteString(s.w, frame); err != nil {
		return err
	}
	return s.rc.Flush()
}

// handleStream answers 200 even for a tab with no live agent, with one ended event, since EventSource cannot
// read a 4xx body. A stream that ends without a reason (the phone left, or remote mode stopped) closes
// without an ended event, so the page's EventSource reconnects. It returns only once Stream has, so no
// write reaches the sink after the response is done.
func (d Deps) handleStream(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	sink := &sseSink{w: w, rc: http.NewResponseController(w)}
	if err := sink.write(""); err != nil {
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	tab := r.PathValue("tab")
	done := make(chan error, 1)
	go func() { done <- d.Stream(ctx, tab, sink) }()
	beat := time.NewTicker(remoteStreamHeartbeat)
	defer beat.Stop()
	for {
		select {
		case err := <-done:
			switch {
			case errors.Is(err, ErrExited):
				sink.event("ended", map[string]string{"reason": handlerExited})
			case err != nil && ctx.Err() == nil:
				log.Printf("remote mode: stream of tab %s: %v\n", tab, err)
			}
			return
		case <-beat.C:
			if err := sink.write(": ping\n\n"); err != nil {
				cancel()
				<-done
				return
			}
		}
	}
}

func (d Deps) handleAct(kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body handlerActBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
			handlerBadRequest(w, "malformed body")
			return
		}
		act := AgentAction{Kind: kind}
		switch kind {
		case ActionSend:
			act.Text = strings.TrimSpace(body.Text)
		case ActionApprove:
			act.PermId = body.PermId
		case ActionDeny:
			act.PermId, act.Text = body.PermId, strings.TrimSpace(body.Text)
		}
		if kind == ActionSend && act.Text == "" {
			handlerBadRequest(w, "text is required")
			return
		}
		if (kind == ActionApprove || kind == ActionDeny) && act.PermId == "" {
			handlerBadRequest(w, "permid is required")
			return
		}
		handlerAgentResult(w, r, d.Act(r.Context(), r.PathValue("tab"), act))
	}
}

func handlerAgentResult(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case err == nil:
		handlerOK(w)
	case errors.Is(err, ErrExited):
		handlerWriteJSON(w, http.StatusGone, map[string]string{"error": "gone", "reason": handlerExited})
	case errors.Is(err, ErrWrongState):
		handlerWriteJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	default:
		log.Printf("remote mode: %s: %v\n", r.URL.Path, err)
		handlerWriteJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
	}
}

func (d Deps) handleInitiative(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		err := d.Initiative(r.Context(), r.PathValue("id"), action)
		switch {
		case err == nil:
			handlerOK(w)
		case errors.Is(err, effortauto.ErrState):
			handlerWriteJSON(w, http.StatusConflict, map[string]string{"error": "that was already answered at the desk"})
		default:
			log.Printf("remote mode: %s: %v\n", r.URL.Path, err)
			handlerWriteJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		}
	}
}

func (d Deps) handleAnswer(w http.ResponseWriter, r *http.Request) {
	var body handlerAnswerBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		handlerBadRequest(w, "malformed body")
		return
	}
	if body.ORef == "" || body.AskId == "" || len(body.Answers) == 0 {
		handlerBadRequest(w, "oref, askid and answers are required")
		return
	}
	err := d.Answer(r.Context(), body.ORef, body.AskId, body.Answers)
	switch {
	case errors.Is(err, ErrAskGone):
		handlerWriteJSON(w, http.StatusConflict, map[string]string{"error": "gone"})
	case err != nil:
		log.Printf("remote mode: answer %s: %v\n", body.ORef, err)
		handlerWriteJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
	default:
		handlerOK(w)
	}
}

// handleOff answers before turning off, and turns off on its own goroutine: Off closes the listener this
// request runs on, and a graceful shutdown would wait on this very handler.
func (d Deps) handleOff(w http.ResponseWriter, r *http.Request) {
	handlerOK(w)
	if f, ok := w.(http.Flusher); ok {
		f.Flush()
	}
	go func() {
		if err := d.Off(context.Background()); err != nil {
			log.Printf("remote mode: turn off from the phone: %v\n", err)
		}
	}()
}

func (d Deps) handleSubscribe(w http.ResponseWriter, r *http.Request) {
	var sub PushSubscription
	if err := json.NewDecoder(r.Body).Decode(&sub); err != nil {
		handlerBadRequest(w, "malformed body")
		return
	}
	// the server posts to this endpoint, so it must be a push service's https url
	u, err := url.Parse(sub.Endpoint)
	if err != nil || u.Scheme != "https" || u.Host == "" || sub.Keys.P256dh == "" || sub.Keys.Auth == "" {
		handlerBadRequest(w, "endpoint must be an https url, and keys.p256dh and keys.auth are required")
		return
	}
	if err := d.Subscribe(r.Context(), sub); err != nil {
		log.Printf("remote mode: store push subscription: %v\n", err)
		handlerWriteJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	handlerOK(w)
}

func handlerBadRequest(w http.ResponseWriter, msg string) {
	handlerWriteJSON(w, http.StatusBadRequest, map[string]string{"error": msg})
}

func handlerOK(w http.ResponseWriter) {
	handlerWriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// handlerWriteJSON sets Content-Length so a flushed response is complete even if the connection closes
// right after.
func handlerWriteJSON(w http.ResponseWriter, status int, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		log.Printf("remote mode: encode response: %v\n", err)
		status = http.StatusInternalServerError
		body = []byte(`{"error":"encode response"}`)
	}
	h := w.Header()
	h.Set("Content-Type", handlerJSONType)
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(status)
	w.Write(body)
}
