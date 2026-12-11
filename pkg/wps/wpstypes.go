// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wps

import (
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
)

// IMPORTANT: When adding a new event constant, you MUST also:
//  1. Add a "// type: <TypeName>" comment (use "none" if no data is sent)
//  2. Add the constant to AllEvents below
//  3. Add an entry to WaveEventDataTypes in pkg/tsgen/tsgenevent.go
//     - Use reflect.TypeOf(YourType{}) for value types
//     - Use reflect.TypeOf((*YourType)(nil)) for pointer types
//     - Use nil if no data is sent for the event
const (
	Event_BlockClose       = "blockclose"       // type: string
	Event_ControllerStatus = "controllerstatus" // type: *blockcontroller.BlockControllerRuntimeStatus
	Event_WaveObjUpdate    = "waveobj:update"   // type: waveobj.WaveObjUpdate
	Event_BlockFile        = "blockfile"        // type: *WSFileEventData
	Event_Config           = "config"           // type: wconfig.WatcherUpdate
	Event_Badge            = "badge"            // type: baseds.BadgeEvent
	Event_AgentStatus      = "agent:status"     // type: baseds.AgentStatusData
	Event_Notify           = "notify"           // type: wshrpc.NotifyCommandData
	Event_OpenFile         = "openfile"         // type: wshrpc.OpenFileData
	Event_AgentAsk         = "agent:ask"        // type: baseds.AgentAskData
	Event_AgentPermission  = "agent:permission" // type: baseds.AgentPermissionData
	Event_JarvisVolunteer  = "jarvis:volunteer" // type: baseds.VolunteerData
	// orchestration engine events (pkg/orchestrate publishes these; the cockpit rail mirrors them)
	DagEventChildDone   = "dag:child-done"   // type: string (task id)
	DagEventBlocked     = "dag:dag-blocked"  // type: string (failure count)
	DagEventComplete    = "dag:dag-complete" // type: string ("all tasks done")
	DagEventTaskSpawned = "dag:task-spawned" // type: string (task id)
	DagEventChildAsk    = "dag:child-ask"    // type: string (JSON {taskid, askid})
	DagEventTaskStalled = "dag:task-stalled" // type: string (task id)
	DagEventTaskRetried = "dag:task-retried" // type: string (task id)
	Event_RunEvent      = "run:event"        // type: wshrpc.RunEventData

	Event_MemHygieneUpdate = "memhygiene:update" // type: none (the setup memory tab re-lists on it)
	Event_RemoteStatus     = "remote:status"     // type: *wshrpc.RemoteStatusData
	Event_EffortUpdate     = "effort:update"     // type: none (the cockpit re-reads its initiatives on it)
	Event_BoardUpdate      = "board:update"      // type: wshrpc.BoardUpdateData
	Event_JudgeUpdate      = "judge:update"      // type: none (scoped to block:<blockid>; the agent's judge cards re-list on it)
	Event_JobUpdate        = "job:update"        // type: *waveobj.Job (the whole record, so progress needs no re-read)
)

var AllEvents []string = []string{
	Event_BlockClose,
	Event_ControllerStatus,
	Event_WaveObjUpdate,
	Event_BlockFile,
	Event_Config,
	Event_Badge,
	Event_AgentStatus,
	Event_Notify,
	Event_OpenFile,
	Event_AgentAsk,
	Event_AgentPermission,
	Event_JarvisVolunteer,
	DagEventChildDone,
	DagEventBlocked,
	DagEventComplete,
	DagEventTaskSpawned,
	DagEventChildAsk,
	DagEventTaskStalled,
	DagEventTaskRetried,
	Event_RunEvent,
	Event_MemHygieneUpdate,
	Event_RemoteStatus,
	Event_EffortUpdate,
	Event_BoardUpdate,
	Event_JudgeUpdate,
	Event_JobUpdate,
}

type WaveEvent struct {
	Event   string   `json:"event"`
	Scopes  []string `json:"scopes,omitempty"`
	Sender  string   `json:"sender,omitempty"`
	Persist int      `json:"persist,omitempty"`
	Data    any      `json:"data,omitempty"`
}

func (e WaveEvent) HasScope(scope string) bool {
	return utilfn.ContainsStr(e.Scopes, scope)
}

type SubscriptionRequest struct {
	Event     string   `json:"event"`
	Scopes    []string `json:"scopes,omitempty"`
	AllScopes bool     `json:"allscopes,omitempty"`
}

const (
	FileOp_Create     = "create"
	FileOp_Delete     = "delete"
	FileOp_Append     = "append"
	FileOp_Truncate   = "truncate"
	FileOp_Invalidate = "invalidate"
)

type WSFileEventData struct {
	ZoneId   string `json:"zoneid"`
	FileName string `json:"filename"`
	FileOp   string `json:"fileop"`
	Data64   string `json:"data64"`
}
