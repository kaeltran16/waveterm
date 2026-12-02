// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"errors"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const judgeTestBlock = "bbbbbbbb-3333-4333-8333-333333333333"

func TestJudgeCmdSendsTheBlockAndWhatTheUserTyped(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want wshrpc.CommandJudgeStartData
	}{
		{"bare", nil, wshrpc.CommandJudgeStartData{}},
		{"one-argument line", []string{"look at the bench"}, wshrpc.CommandJudgeStartData{Line: "look at the bench"}},
		{"words joined", []string{"look", "at", "the", "bench"}, wshrpc.CommandJudgeStartData{Line: "look at the bench"}},
		{"again", []string{"again"}, wshrpc.CommandJudgeStartData{Again: true}},
		{"again with a line", []string{"again", "it was 5 of 15"}, wshrpc.CommandJudgeStartData{Again: true, Line: "it was 5 of 15"}},
		{"again word is not a prefix", []string{"againstthegrain"}, wshrpc.CommandJudgeStartData{Line: "againstthegrain"}},
		{"again later in the line is the line", []string{"look", "again"}, wshrpc.CommandJudgeStartData{Line: "look again"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var got []wshrpc.CommandJudgeStartData
			send := func(d wshrpc.CommandJudgeStartData) error {
				got = append(got, d)
				return nil
			}
			if err := judgeStart(judgeTestBlock, tt.args, send); err != nil {
				t.Fatal(err)
			}
			if len(got) != 1 {
				t.Fatalf("sent %d requests, want 1", len(got))
			}
			tt.want.BlockId = judgeTestBlock
			if got[0] != tt.want {
				t.Errorf("sent %+v, want %+v", got[0], tt.want)
			}
		})
	}
}

func TestJudgeCmdReturnsTheRpcError(t *testing.T) {
	boom := errors.New("a judge is still reading this session's proposal")
	err := judgeStart(judgeTestBlock, nil, func(wshrpc.CommandJudgeStartData) error { return boom })
	if !errors.Is(err, boom) {
		t.Errorf("err = %v, want the server's refusal as it came", err)
	}
}
