// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"errors"
	"fmt"
	"log"

	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// Reground is the opening a compaction drops, given back to the conductor after it: the initiative, its kickoff
// file, its skill, and the re-read due before its next call. "" for any block but a handed-off claude conductor's
// own: Arc leaves a conductor in its kickoff and a pi conductor to their own after-compaction rules.
func Reground(ctx context.Context, blockORef string) string {
	oref, err := waveobj.ParseORef(blockORef)
	if err != nil || oref.OType != waveobj.OType_Block {
		return ""
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, oref.OID)
	if err != nil || tabId == "" {
		return ""
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil || tab == nil {
		return ""
	}
	// the tab's own mark, not EffortOf's parent walk: a worker is not re-grounded as its conductor
	oid := effortstore.BareOID(tab.Meta.GetString(waveobj.MetaKey_SessionConductor, ""))
	if oid == "" {
		return ""
	}
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		if !errors.Is(err, wstore.ErrNotFound) {
			log.Printf("conductor: reading initiative %s to re-ground its conductor: %v", oid, err)
		}
		return ""
	}
	if !handedOffClaude(e.Autonomy) || e.Autonomy.Conductor != waveobj.MakeORef(waveobj.OType_Tab, tabId).String() {
		return ""
	}
	return fmt.Sprintf("%s\nIts kickoff is done; the kickoff file is %s. You work by the %s skill.\n"+
		"A compaction just dropped the chunk plan from your context: before your next call, re-read `wsh effort show %s --brief` and the kickoff file.",
		identityLine(e), e.Autonomy.Kickoff, conductorSkill, e.OID)
}

// handedOffClaude reports a claude conductor past its kickoff: the only one Arc compacts and re-grounds.
func handedOffClaude(a *waveobj.EffortAutonomy) bool {
	return a != nil && a.Kickoff != "" && (a.Harness == "" || a.Harness == defaultHarness)
}

// identityLine names the initiative a conductor drives; its session lists under that initiative by it
// (agentsessions.ConductorEffortOf), so it opens the prompt.
func identityLine(e *waveobj.Effort) string {
	return fmt.Sprintf("%s%q (effort %s).", agentsessions.ConductorOpening, e.Title, e.OID)
}
