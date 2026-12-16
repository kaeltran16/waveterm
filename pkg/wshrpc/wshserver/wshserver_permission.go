// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentobserve"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func init() {
	agentask.PermissionAnsweredHook = publishAnsweredState
}

// publishAnsweredState reports, for an agent whose permission prompt was answered, the state the answer leaves: claude
// reports nothing until the allowed call ends, and nothing at all after a refusal. It goes through publishEvent, so the
// idle ends the turn as claude's own would about a minute later. Its time is the answer's, so whatever the agent reports
// after it wins.
func publishAnsweredState(blockId string, answer agentask.PermissionAnswer) {
	data := orchestrate.LatestAgentStatus(blockId, "")
	// nothing names the agent, transcript and session to report for, or the session is over
	if data.State == "" || data.Ended {
		return
	}
	state := baseds.AgentState_Working
	if answer.Rejected {
		state = baseds.AgentState_Idle
	}
	ev := blockcontroller.AgentStatusEvent(blockId, state, data.Agent, answer.Ts)
	data.State, data.Ts = state, answer.Ts
	// these describe the last report's moment, not the session
	data.Hook, data.NotificationType, data.Detail, data.ToolKey, data.Usage = "", "", "", "", nil
	ev.Data = data
	publishEvent(context.Background(), ev)
}

func (ws *WshServer) AgentPermissionCommand(ctx context.Context, data wshrpc.CommandAgentPermissionData) (string, error) {
	if data.ORef == "" || data.ToolName == "" {
		return "", fmt.Errorf("oref and tool name are required")
	}
	oref, err := waveobj.ParseORef(data.ORef)
	if err != nil {
		return "", fmt.Errorf("invalid oref %q: %w", data.ORef, err)
	}
	p := agentask.PendingPermission{
		PermId:    uuid.New().String(),
		BlockId:   oref.OID,
		ToolName:  data.ToolName,
		ToolInput: data.ToolInput,
		ToolKey:   data.ToolKey,
		Choices:   agentask.PermissionChoices(data.ToolName, data.HasSuggestions),
		Ts:        time.Now().UnixMilli(),
	}
	agentask.GlobalPermissions.Raise(data.ORef, p)
	agentask.PublishPermission(baseds.AgentPermissionData{
		ORef:      data.ORef,
		PermId:    p.PermId,
		ToolName:  p.ToolName,
		ToolInput: p.ToolInput,
		Choices:   p.Choices,
		Ts:        p.Ts,
	})
	return p.PermId, nil
}

func (ws *WshServer) AnswerAgentPermissionCommand(ctx context.Context, data wshrpc.CommandAnswerAgentPermissionData) error {
	if data.ORef == "" || data.PermId == "" {
		return fmt.Errorf("oref and permid are required")
	}
	return agentask.DeliverPermission(data.ORef, data.PermId, data.Choice)
}

func (ws *WshServer) AgentPermissionListCommand(ctx context.Context) ([]baseds.AgentPermissionData, error) {
	return listAgentPermissions(agentask.GlobalPermissions.All()), nil
}

func listAgentPermissions(all map[string][]agentask.PendingPermission) []baseds.AgentPermissionData {
	list := []baseds.AgentPermissionData{}
	for oref, queue := range all {
		for _, p := range queue {
			list = append(list, baseds.AgentPermissionData{
				ORef:      oref,
				PermId:    p.PermId,
				ToolName:  p.ToolName,
				ToolInput: p.ToolInput,
				Choices:   p.Choices,
				Ts:        p.Ts,
			})
		}
	}
	return list
}

// retirePermissions drops the pending permission requests a status proves answered elsewhere: a PostToolUse
// or PostToolUseFailure for the same tool call, or a new prompt, a Stop, a new session or the session's end after
// them, or a later idle whose transcript has no call left open (a rejection in the terminal fires no Post hook
// and no Stop). It runs before publishEvent's stale and out-of-turn drops, since a late PostToolUse those
// discard still proves its tool ran.
func retirePermissions(ev *wps.WaveEvent) {
	if ev == nil || ev.Event != wps.Event_AgentStatus {
		return
	}
	var data baseds.AgentStatusData
	if err := utilfn.ReUnmarshal(&data, ev.Data); err != nil || data.ORef == "" || data.Ts == 0 {
		return
	}
	var retired []agentask.PendingPermission
	switch data.Hook {
	case baseds.AgentHook_PostToolUse, baseds.AgentHook_PostToolUseFailure:
		retired = agentask.GlobalPermissions.RetireKey(data.ORef, data.ToolKey, data.Ts)
	case baseds.AgentHook_UserPromptSubmit, baseds.AgentHook_Stop, baseds.AgentHook_SessionStart:
		retired = agentask.GlobalPermissions.RetireUpTo(data.ORef, data.Ts)
	default:
		if data.Ended {
			retired = agentask.GlobalPermissions.RetireUpTo(data.ORef, data.Ts)
			dropAskOnEnd(data.ORef, data.Ts)
		} else if data.State == baseds.AgentState_Idle && len(agentask.GlobalPermissions.List(data.ORef)) > 0 && toolCallSettled(data.TranscriptPath) {
			retired = agentask.GlobalPermissions.RetireUpTo(data.ORef, data.Ts)
		}
	}
	for _, p := range retired {
		agentask.PublishPermission(baseds.AgentPermissionData{ORef: data.ORef, PermId: p.PermId, Cleared: true})
	}
}

// toolCallSettled reports a transcript with no tool call left open. claude's idle_prompt can fire while a
// permission dialog is still on screen, so an idle alone does not prove the request was answered. A status with
// no transcript, or one that cannot be read, proves nothing and keeps the request.
func toolCallSettled(transcriptPath string) bool {
	if transcriptPath == "" {
		return false
	}
	open, err := agentobserve.ToolCallOpen(transcriptPath)
	if err != nil {
		log.Printf("retire permissions: reading transcript %s: %v\n", transcriptPath, err)
		return false
	}
	return !open
}
