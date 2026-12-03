// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/remotemode"
)

func TestUnknownFixtureFails(t *testing.T) {
	if _, err := newPreview("nope", time.Now(), io.Discard); err == nil {
		t.Fatal("an unknown fixture must fail")
	}
}

// what is answered leaves the list and is recorded once; what the desk took first leaves it and is refused
func TestPreviewAnswersWhatWaits(t *testing.T) {
	var out bytes.Buffer
	p, err := newPreview(fixtureMore, time.Now(), &out)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	answer := func(oref, askid string) error {
		return p.answer(ctx, oref, askid, []baseds.AgentAnswerItem{{SelectedIndexes: []int{0}}})
	}
	if err := answer(withdrawnORef, "fx-ask-withdrawn"); !errors.Is(err, remotemode.ErrAskGone) {
		t.Errorf("the withdrawn question = %v, want ErrAskGone", err)
	}
	if err := answer("block:fx-push-worker", "fx-ask-checks"); err != nil {
		t.Error(err)
	}
	if err := answer("block:fx-push-worker", "fx-ask-checks"); !errors.Is(err, remotemode.ErrAskGone) {
		t.Errorf("a second answer = %v, want ErrAskGone", err)
	}
	if err := p.initiative(ctx, goneInitiative, "stop"); !errors.Is(err, effortauto.ErrState) {
		t.Errorf("the check-in taken at the desk = %v, want ErrState", err)
	}
	if err := p.initiative(ctx, "fx-vault-tidy", "ack"); err != nil {
		t.Error(err)
	}
	got, _ := p.waiting(ctx)
	if len(got.Questions) != 0 || len(got.Initiatives) != 1 || got.Initiatives[0].Id != "fx-parser-rewrite" {
		t.Errorf("still waiting: %+v and %+v, want only fx-parser-rewrite", got.Questions, got.Initiatives)
	}
	want := `REMOTEPREVIEW answer {"answers":[{"selectedindexes":[0]}],"askid":"fx-ask-checks","oref":"block:fx-push-worker"}` + "\n" +
		`REMOTEPREVIEW initiative {"action":"ack","id":"fx-vault-tidy"}` + "\n"
	if out.String() != want {
		t.Errorf("recorded:\n%s\nwant:\n%s", out.String(), want)
	}
}

func TestPreviewServes(t *testing.T) {
	vapid, err := vapidPublic()
	if err != nil {
		t.Fatal(err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	if ip := ln.Addr().(*net.TCPAddr).IP; !ip.IsLoopback() {
		t.Fatalf("want a loopback listener, got %s", ip)
	}
	base := "http://" + ln.Addr().String()
	p, err := newPreview(fixtureMain, time.Now(), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: p.handler(base, vapid)}
	go srv.Serve(ln)
	t.Cleanup(func() { srv.Close() })

	page := previewGet(t, base+"/")
	if !strings.Contains(page, "phone.js") {
		t.Fatalf("GET /: want the phone page, got %q", page)
	}
	var got remotemode.PhoneList
	if err := json.Unmarshal([]byte(previewGet(t, base+"/api/waiting")), &got); err != nil {
		t.Fatal(err)
	}
	if got.VapidPublic != vapid || len(got.Shown) != 1 {
		t.Errorf("GET /api/waiting: vapid %q and %d shown, want %q and 1", got.VapidPublic, len(got.Shown), vapid)
	}
	var rows []string
	for _, p := range got.Projects {
		for _, r := range p.Rows {
			rows = append(rows, p.Name+": "+r.Name+" "+r.State)
		}
	}
	// the Prototype's board, in its order
	want := []string{
		"waveterm: fix-tree-row asking", "waveterm: conductor · phone-app check-in", "waveterm: chunk-3-worker working",
		"waveterm: remote-rethink idle", "siem: parser-pipeline permission", "siem: weekly-report working", "obsidian/Work: notes-tidy idle",
	}
	if !slices.Equal(rows, want) {
		t.Errorf("rows:\n got %q\nwant %q", rows, want)
	}
}

func previewGet(t *testing.T, url string) string {
	t.Helper()
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET %s: %d %s", url, res.StatusCode, body)
	}
	return string(body)
}
