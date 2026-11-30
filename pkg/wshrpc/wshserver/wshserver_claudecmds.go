// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"

	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/claudecmds"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func (ws *WshServer) SetClaudeLiveCommandsCommand(ctx context.Context, data wshrpc.CommandSetClaudeLiveCommandsData) error {
	list := make([]claudecmds.LiveCommand, len(data.Commands))
	for i, c := range data.Commands {
		list[i] = claudecmds.LiveCommand{Name: c.Name, Description: c.Description, Source: c.Source, Plugin: c.Plugin}
	}
	return claudecmds.SetLive(data.BlockId, list)
}

// GetClaudeLiveCommandsCommand answers an empty list, not nil, for a block with none: the wire carries [] either way
// and the frontend falls back to its built-ins on empty.
func (ws *WshServer) GetClaudeLiveCommandsCommand(ctx context.Context, data wshrpc.CommandGetClaudeLiveCommandsData) ([]wshrpc.ClaudeCommandInfo, error) {
	list, _ := claudecmds.GetLive(data.BlockId)
	out := make([]wshrpc.ClaudeCommandInfo, len(list))
	for i, c := range list {
		out[i] = wshrpc.ClaudeCommandInfo{Name: c.Name, Description: c.Description, Source: c.Source, Plugin: c.Plugin}
	}
	return out, nil
}

// RequestClaudeSessionCommand asks the block's mod for a snapshot. A block with no stream, or a full one, answers
// false: the Session tab then says the session cannot answer, which is no failure of the call.
func (ws *WshServer) RequestClaudeSessionCommand(ctx context.Context, data wshrpc.CommandRequestClaudeSessionData) (bool, error) {
	return agentctl.Send(data.BlockId, agentctl.Msg{Measure: true}), nil
}

// SetClaudeMcpServerCommand asks the block's mod to run /mcp enable|disable. Like a snapshot request it answers false
// when the block has no stream or a full one; the mod answers the toggle itself with the snapshot it publishes next.
func (ws *WshServer) SetClaudeMcpServerCommand(ctx context.Context, data wshrpc.CommandSetClaudeMcpServerData) (bool, error) {
	if err := claudecmds.CheckName("MCP server", data.Server); err != nil {
		return false, err
	}
	return agentctl.Send(data.BlockId, agentctl.Msg{McpServer: data.Server, McpEnable: data.Enable}), nil
}

func (ws *WshServer) SetClaudeSkillOverrideCommand(ctx context.Context, data wshrpc.CommandSetClaudeSkillOverrideData) error {
	return claudecmds.SetSkillOverride(data.Cwd, data.Skill, data.Scope, data.On)
}

func (ws *WshServer) SetClaudeSessionCommand(ctx context.Context, data wshrpc.CommandSetClaudeSessionData) error {
	return claudecmds.SetSession(data.BlockId, data.Snapshot)
}

func (ws *WshServer) GetClaudeSessionCommand(ctx context.Context, data wshrpc.CommandGetClaudeSessionData) (wshrpc.ClaudeSessionSnapshot, error) {
	s, _ := claudecmds.GetSession(data.BlockId)
	return wshrpc.ClaudeSessionSnapshot{Ts: s.Ts, Snapshot: s.Snapshot}, nil
}
