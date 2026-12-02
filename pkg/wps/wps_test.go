// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wps

import (
	"sync"
	"testing"
	"time"
)

type recordClient struct {
	mu   sync.Mutex
	sent []WaveEvent
}

func (c *recordClient) SendEvent(routeId string, event WaveEvent) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sent = append(c.sent, event)
}

func (c *recordClient) count() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.sent)
}

func TestListenerCannotStopDelivery(t *testing.T) {
	b := &BrokerType{Lock: &sync.Mutex{}, SubMap: map[string]*BrokerSubscription{}, PersistMap: map[persistKey]*persistEventWrap{}}
	client := &recordClient{}
	b.SetClient(client)
	b.Subscribe("route-1", SubscriptionRequest{Event: "x", AllScopes: true})

	release := make(chan struct{})
	defer close(release)
	heard := make(chan WaveEvent, 4)
	b.AddListener("x", func(WaveEvent) { panic("listener bug") })
	b.AddListener("x", func(WaveEvent) { <-release })
	b.AddListener("x", func(ev WaveEvent) { heard <- ev })
	b.AddListener("other", func(ev WaveEvent) { heard <- ev })

	published := make(chan struct{})
	go func() {
		b.Publish(WaveEvent{Event: "x", Data: 1})
		b.Publish(WaveEvent{Event: "x", Data: 2})
		close(published)
	}()
	select {
	case <-published:
	case <-time.After(5 * time.Second):
		t.Fatal("Publish blocked on a listener")
	}
	if got := client.count(); got != 2 {
		t.Fatalf("subscriber got %d events, want 2", got)
	}
	for range 2 {
		select {
		case ev := <-heard:
			if ev.Event != "x" {
				t.Fatalf("listener for x heard %q", ev.Event)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("a healthy listener was not called")
		}
	}
	select {
	case ev := <-heard:
		t.Fatalf("unexpected extra call: %+v", ev)
	case <-time.After(50 * time.Millisecond):
	}
}
