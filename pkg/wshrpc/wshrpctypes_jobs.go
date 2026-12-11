// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshrpc

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

// JobCommands are the long commands an agent starts with `wsh job start`. wavesrv runs them outside the agent's
// process tree; the record, its output and the line owed at its end live in pkg/jobs.
type JobCommands interface {
	JobStartCommand(ctx context.Context, data CommandJobStartData) (*CommandJobStartRtnData, error)
	// the rows: jobs still running, and ended ones whose line is held or notified, unread
	JobListCommand(ctx context.Context) ([]*waveobj.Job, error)
	JobKillCommand(ctx context.Context, data CommandJobKillData) error
	// marks a held or notified line read, which takes its row away
	JobDismissCommand(ctx context.Context, data CommandJobDismissData) error
}

type CommandJobStartData struct {
	BlockId   string `json:"blockid"` // the starting agent's block
	Cwd       string `json:"cwd"`
	Command   string `json:"command"`
	EffortOID string `json:"effortoid,omitempty"` // a chunk job: the initiative it works for
	Chunk     string `json:"chunk,omitempty"`
	Total     int    `json:"total,omitempty"`
	Count     string `json:"count,omitempty"` // each output line containing it adds one to the job's done count
}

type CommandJobStartRtnData struct {
	JobId      string `json:"jobid"`
	OutputPath string `json:"outputpath"`
}

type CommandJobKillData struct {
	JobId string `json:"jobid"`
}

type CommandJobDismissData struct {
	JobId string `json:"jobid"`
}
