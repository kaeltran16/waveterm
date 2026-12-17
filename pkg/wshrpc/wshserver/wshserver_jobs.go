// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/conductor"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshutil"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// jobWaitSlice is how long one JobWaitCommand blocks, under the 5 s wshrpc call limit.
const jobWaitSlice = 3 * time.Second

// JobStartCommand runs a command for the agent in data.BlockId, outside that agent's process tree.
func (ws *WshServer) JobStartCommand(ctx context.Context, data wshrpc.CommandJobStartData) (*wshrpc.CommandJobStartRtnData, error) {
	if data.BlockId == "" {
		return nil, errors.New("a job is started by an agent, and this caller has no WAVETERM_BLOCKID (a job cannot start another job)")
	}
	if strings.TrimSpace(data.Command) == "" {
		return nil, errors.New("no command to run: put it after --")
	}
	if (data.Total > 0) != (data.Count != "") || data.Total < 0 {
		return nil, errors.New("--total <n> and --count <substring> go together, with n above 0")
	}
	if (data.EffortOID != "") != (data.Chunk != "") {
		return nil, errors.New("--chunk takes an initiative and a chunk label")
	}
	if !data.Owned && (data.Attach || data.TimeoutMs != 0 || len(data.Env) > 0) {
		return nil, errors.New("attach, a timeout and an env are for an owned job")
	}
	if data.TimeoutMs < 0 || (data.TimeoutMs > 0 && !data.Attach) {
		return nil, errors.New("a timeout is for an attached job, and is not below 0")
	}
	if data.Owned && data.EffortOID != "" {
		return nil, errors.New("--chunk is for a plain job: an owned job's end goes to its worker")
	}
	if data.EffortOID != "" {
		if err := checkJobChunk(ctx, data.EffortOID, data.Chunk); err != nil {
			return nil, err
		}
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, data.BlockId)
	if err != nil {
		return nil, fmt.Errorf("finding the tab of block %s: %w", data.BlockId, err)
	}
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		return nil, fmt.Errorf("reading tab %s: %w", tabId, err)
	}
	env, err := jobIdentityEnv(ctx, data.BlockId, tabId)
	if err != nil {
		return nil, err
	}
	job := &waveobj.Job{
		Command:     data.Command,
		Cwd:         data.Cwd,
		TabId:       tabId,
		ParentTabId: agentworker.ParentOf(tab),
		EffortOID:   data.EffortOID,
		Chunk:       data.Chunk,
		Total:       data.Total,
		Count:       data.Count,
		Owned:       data.Owned,
		Attached:    data.Attach,
		TimeoutMs:   data.TimeoutMs,
	}
	var base []string
	if data.Owned && len(data.Env) > 0 {
		base = make([]string, 0, len(data.Env))
		for k, v := range data.Env {
			base = append(base, k+"="+v)
		}
	}
	if err := jobs.Start(ctx, job, base, env); err != nil {
		return nil, err
	}
	return &wshrpc.CommandJobStartRtnData{JobId: job.OID, OutputPath: job.OutputPath}, nil
}

// checkJobChunk refuses a chunk job whose initiative has no conductor here to hear its line. One still at kickoff is
// allowed: its line is held until it reaches auto, as a wake is.
func checkJobChunk(ctx context.Context, effortOID, chunk string) error {
	e, err := effortstore.Get(ctx, effortOID)
	if errors.Is(err, wstore.ErrNotFound) {
		return fmt.Errorf("--chunk: unknown initiative %s", effortOID)
	}
	if err != nil {
		return fmt.Errorf("--chunk: reading initiative %s: %w", effortOID, err)
	}
	if e.Autonomy == nil {
		return fmt.Errorf("--chunk: initiative %s is not autonomous, so no conductor would hear the job end; start a plain job instead", effortOID)
	}
	if e.Autonomy.State == waveobj.EffortAuto_Done || e.Status == "done" || e.Status == "archived" {
		return fmt.Errorf("--chunk: initiative %s is done; start a plain job instead", effortOID)
	}
	if conductor.Elsewhere(ctx, e.Autonomy) {
		return fmt.Errorf("--chunk: initiative %s's conductor runs on another machine; start a plain job instead", effortOID)
	}
	if !slices.ContainsFunc(e.Chunks, func(c waveobj.EffortChunk) bool { return c.Label == chunk }) {
		return fmt.Errorf("--chunk: initiative %s has no chunk %q", effortOID, chunk)
	}
	return nil
}

// jobIdentityEnv is what lets a job's own scripts use wsh as the starting agent, without its WAVETERM_BLOCKID.
func jobIdentityEnv(ctx context.Context, blockId, tabId string) (map[string]string, error) {
	jwt, err := wshutil.MakeClientJWTToken(wshrpc.RpcContext{
		ProcRoute: true,
		SockName:  wavebase.GetDomainSocketName(),
		BlockId:   blockId,
	})
	if err != nil {
		return nil, fmt.Errorf("making the job's token: %w", err)
	}
	env := map[string]string{
		wshutil.WaveJwtTokenVarName: jwt,
		"WAVETERM_TABID":            tabId,
		"WAVETERM_CLIENTID":         wstore.GetClientId(),
		"WAVETERM":                  "1",
	}
	wsId, err := wstore.DBFindWorkspaceForTabId(ctx, tabId)
	if err != nil {
		return nil, fmt.Errorf("finding the workspace of tab %s: %w", tabId, err)
	}
	if wsId != "" {
		env["WAVETERM_WORKSPACEID"] = wsId
	}
	return env, nil
}

func (ws *WshServer) JobListCommand(ctx context.Context) ([]*waveobj.Job, error) {
	return jobs.Rows(ctx)
}

func (ws *WshServer) JobKillCommand(ctx context.Context, data wshrpc.CommandJobKillData) error {
	return jobs.Kill(ctx, data.JobId)
}

// JobWaitCommand waits up to jobWaitSlice on an owned job of the tab of data.BlockId.
func (ws *WshServer) JobWaitCommand(ctx context.Context, data wshrpc.CommandJobWaitData) (*wshrpc.CommandJobWaitRtnData, error) {
	if data.BlockId == "" {
		return nil, errors.New("a job is waited on by the agent that started it, and this caller has no WAVETERM_BLOCKID")
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, data.BlockId)
	if err != nil {
		return nil, fmt.Errorf("finding the tab of block %s: %w", data.BlockId, err)
	}
	job, tail, err := jobs.Wait(ctx, data.JobId, tabId, jobWaitSlice)
	if err != nil {
		return nil, err
	}
	return &wshrpc.CommandJobWaitRtnData{Job: job, Tail: tail}, nil
}

func (ws *WshServer) JobDismissCommand(ctx context.Context, data wshrpc.CommandJobDismissData) error {
	return jobs.Dismiss(ctx, data.JobId)
}
