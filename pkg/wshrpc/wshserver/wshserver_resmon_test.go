// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/resmon"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// seedResMonTab stores a tab named name with one block and returns the block id and the tab oref.
func seedResMonTab(t *testing.T, name, agent string) (blockId, tabORef string) {
	t.Helper()
	ctx := context.Background()
	tab := &waveobj.Tab{OID: uuid.NewString(), Name: name, Meta: waveobj.MetaMapType{}}
	if agent != "" {
		tab.Meta[waveobj.MetaKey_SessionAgent] = agent
	}
	if err := wstore.DBInsert(ctx, tab); err != nil {
		t.Fatal(err)
	}
	block := &waveobj.Block{OID: uuid.NewString(), ParentORef: "tab:" + tab.OID}
	if err := wstore.DBInsert(ctx, block); err != nil {
		t.Fatal(err)
	}
	return block.OID, "tab:" + tab.OID
}

// markResMonTab adds meta to the tab at tabORef.
func markResMonTab(t *testing.T, tabORef string, meta waveobj.MetaMapType) {
	t.Helper()
	oref, err := waveobj.ParseORef(tabORef)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := wstore.UpdateObjectMeta(context.Background(), oref, meta, false); err != nil {
		t.Fatal(err)
	}
}

func workerPhase(tabORef string) []waveobj.RunPhase {
	return []waveobj.RunPhase{{Kind: "execute", State: "running", WorkerOrefs: []string{tabORef}}}
}

// seedWorkerRun stores run with tabORef as its worker, stamped as every spawn stamps it
func seedWorkerRun(t *testing.T, channelId, tabORef string, run waveobj.Run) waveobj.Run {
	t.Helper()
	run.Phases = workerPhase(tabORef)
	run = seedUsageRun(t, channelId, run)
	if err := wstore.StampWorkerOwner(context.Background(), tabORef, "run:"+run.ID, "channel:"+run.ChannelOID); err != nil {
		t.Fatal(err)
	}
	return run
}

func TestResMonResolverLabels(t *testing.T) {
	ctx := context.Background()
	blockOwner := func(id string) jobobject.Owner { return jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: id} }
	ownedJob := func(id string) jobobject.Owner {
		return jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: id, Job: "job-1"}
	}

	agentBlock, _ := seedResMonTab(t, "waveterm", "claude")
	shellBlock, _ := seedResMonTab(t, "scratch", "")
	leadBlock, leadTab := seedResMonTab(t, "lead tab", "pi")
	workerBlock, workerTab := seedResMonTab(t, "worker tab", "pi")

	lead := seedWorkerRun(t, "", leadTab, waveobj.Run{Mode: "orchestrator", Goal: "the goal\nmore", DagORef: uuid.NewString()})
	dag := waveobj.TaskGroup{OID: lead.DagORef, ID: lead.DagORef, RunID: lead.ID, ChannelId: lead.ChannelOID, Title: "cache-miss notice",
		Tasks: []waveobj.TaskNode{{ID: "2"}}}
	if err := wstore.AppendDag(ctx, &dag); err != nil {
		t.Fatal(err)
	}
	seedWorkerRun(t, lead.ChannelOID, workerTab, waveobj.Run{TaskId: "2", DagORef: lead.DagORef})
	reviewBlock, reviewTab := seedResMonTab(t, "review tab", "claude")
	seedWorkerRun(t, lead.ChannelOID, reviewTab, waveobj.Run{TaskId: "2", Review: true, DagORef: lead.DagORef})
	verifierBlock, verifierTab := seedResMonTab(t, "verifier tab", "claude")
	seedWorkerRun(t, lead.ChannelOID, verifierTab, waveobj.Run{StageRole: jarvis.UsageRole_Verifier, DagORef: lead.DagORef})
	endReviewBlock, endReviewTab := seedResMonTab(t, "end review tab", "claude")
	seedWorkerRun(t, lead.ChannelOID, endReviewTab, waveobj.Run{StageRole: jarvis.UsageRole_EndReviewer, DagORef: lead.DagORef})
	quick := seedUsageRun(t, "", waveobj.Run{Mode: "quick", Goal: "fix the cache\nthen tidy"})
	goneRun := uuid.NewString()
	initiative := &waveobj.Effort{Title: "Cache rework"}
	if err := effortstore.Create(ctx, initiative); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, initiative.OID)
	conductorBlock, conductorTab := seedResMonTab(t, "Conductor: Cache rework", "claude")
	markResMonTab(t, conductorTab, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + initiative.OID})
	conductorWorkerBlock, conductorWorkerTab := seedResMonTab(t, "Split the cache reader", "claude")
	markResMonTab(t, conductorWorkerTab, waveobj.MetaMapType{agentworker.MetaParentTab: strings.TrimPrefix(conductorTab, "tab:")})
	nestedWorkerBlock, nestedWorkerTab := seedResMonTab(t, "Read the old reader", "pi")
	markResMonTab(t, nestedWorkerTab, waveobj.MetaMapType{agentworker.MetaParentTab: strings.TrimPrefix(conductorWorkerTab, "tab:")})
	lostBlock, lostTab := seedResMonTab(t, "Conductor: gone", "claude")
	goneEffort := uuid.NewString()
	markResMonTab(t, lostTab, waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + goneEffort})

	cases := []struct {
		name  string
		owner jobobject.Owner
		want  resmon.OwnerInfo
	}{
		{"agent tab", blockOwner(agentBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_AgentTab, Label: "waveterm", Runtime: "claude", Agent: true}},
		{"terminal tab", blockOwner(shellBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_AgentTab, Label: "scratch"}},
		{"run worker", blockOwner(workerBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunWorker, Label: "cache-miss notice", RunId: lead.ID, Role: "Task 2", Runtime: "pi", Agent: true}},
		{"task reviewer", blockOwner(reviewBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunWorker, Label: "cache-miss notice", RunId: lead.ID, Role: "Task 2 review", Runtime: "claude", Agent: true}},
		{"final verifier", blockOwner(verifierBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunWorker, Label: "cache-miss notice", RunId: lead.ID, Role: "Verifier", Runtime: "claude", Agent: true}},
		{"end reviewer", blockOwner(endReviewBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunWorker, Label: "cache-miss notice", RunId: lead.ID, Role: "End reviewer", Runtime: "claude", Agent: true}},
		{"run lead", blockOwner(leadBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunWorker, Label: "cache-miss notice", RunId: lead.ID, Role: "Lead", Runtime: "pi", Agent: true}},
		{"run command", jobobject.Owner{Kind: jobobject.OwnerKind_RunCmd, Id: lead.ID, Cmd: "Verify"},
			resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunCmd, Label: "cache-miss notice", RunId: lead.ID, Role: "Verify"}},
		{"run command at a merge", jobobject.Owner{Kind: jobobject.OwnerKind_RunCmd, Id: lead.ID, Cmd: "Verify", Task: "2"},
			resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunCmd, Label: "cache-miss notice", RunId: lead.ID, Role: "Task 2 Verify"}},
		{"run command without a dag", jobobject.Owner{Kind: jobobject.OwnerKind_RunCmd, Id: quick.ID, Cmd: "Setup"},
			resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunCmd, Label: "fix the cache", RunId: quick.ID, Role: "Setup"}},
		{"run command of a gone run", jobobject.Owner{Kind: jobobject.OwnerKind_RunCmd, Id: goneRun, Cmd: "Final"},
			resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunCmd, Label: "Orchestrator run", RunId: goneRun, Role: "Final"}},
		{"conductor", blockOwner(conductorBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_AgentTab, Label: "Cache rework", EffortId: initiative.OID, Role: "Conductor", Runtime: "claude", Agent: true}},
		{"conductor's worker", blockOwner(conductorWorkerBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_AgentTab, Label: "Cache rework", EffortId: initiative.OID, Role: "Split the cache reader", Runtime: "claude", Agent: true}},
		{"worker of a conductor's worker", blockOwner(nestedWorkerBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_AgentTab, Label: "Cache rework", EffortId: initiative.OID, Role: "Read the old reader", Runtime: "pi", Agent: true}},
		{"conductor of a gone initiative", blockOwner(lostBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_AgentTab, Label: "Autonomous initiative", EffortId: goneEffort, Role: "Conductor", Runtime: "claude", Agent: true}},
		{"unresolvable block", blockOwner(uuid.NewString()), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_AgentTab, Label: "Closed tab"}},
		{"owned job of an agent tab", ownedJob(agentBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_AgentTab, Label: "waveterm", Role: "Job", Runtime: "claude"}},
		{"owned job of a run worker", ownedJob(workerBlock), resmon.OwnerInfo{Kind: wshrpc.ResMonOwner_RunWorker, Label: "cache-miss notice", RunId: lead.ID, Role: "Job", Runtime: "pi"}},
	}
	for _, c := range cases {
		if got := resolveResMonOwner(ctx, c.owner); got != c.want {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
		}
	}
}
