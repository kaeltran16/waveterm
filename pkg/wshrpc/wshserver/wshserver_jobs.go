// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"

	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

var errNoJobRunner = errors.New("jobs: this build has no job runner yet")

func (ws *WshServer) JobStartCommand(ctx context.Context, data wshrpc.CommandJobStartData) (*wshrpc.CommandJobStartRtnData, error) {
	return nil, errNoJobRunner
}

func (ws *WshServer) JobListCommand(ctx context.Context) ([]*waveobj.Job, error) {
	return jobs.Rows(ctx)
}

func (ws *WshServer) JobKillCommand(ctx context.Context, data wshrpc.CommandJobKillData) error {
	return errNoJobRunner
}

func (ws *WshServer) JobDismissCommand(ctx context.Context, data wshrpc.CommandJobDismissData) error {
	return jobs.Dismiss(ctx, data.JobId)
}
