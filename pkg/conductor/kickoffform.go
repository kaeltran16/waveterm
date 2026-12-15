// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const brainstormFileName = "brainstorm.json"

// brainstormsDir holds a project's brainstorms, a folder per topic
var brainstormsDir = filepath.Join(".superpowers", "brainstorm")

// attachKickoffForm names the kickoff's brainstorm.json on the tab of a conductor whose turn ended in its kickoff, so
// the window draws its form. The write hook (brainstormRevealFor) attaches sooner, but only sees a file written in this
// session: a conductor asking again about an older one had no form. Call it before noteSession, which clears the busy
// mark it reads.
func attachKickoffForm(ctx context.Context, data *baseds.AgentStatusData) {
	// the cheap checks first: every agent's every status comes here
	if data == nil || data.State != baseds.AgentState_Idle || data.Ended || data.Hook == baseds.AgentHook_SessionStart {
		return
	}
	oid, blockId := conductorOfStatus(ctx, data.ORef)
	if oid == "" {
		return
	}
	// pi names no hook, so its session's start is told from a turn's end only by the turn that was open
	if data.Hook != baseds.AgentHook_Stop && !busyMarked(ctx, blockId) {
		return
	}
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		log.Printf("conductor: loading initiative %s for its kickoff form: %v", oid, err)
		return
	}
	if e.Autonomy == nil || e.Autonomy.State != waveobj.EffortAuto_Kickoff {
		return
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		return
	}
	// the folder the session was started in, not the status's cwd, which follows the agent's cd
	path := newestKickoffForm(block.Meta.GetString(waveobj.MetaKey_CmdCwd, ""), oid)
	if path == "" {
		return
	}
	if err := attachForm(ctx, block.ParentORef, path); err != nil {
		log.Printf("conductor: attaching the kickoff form %s of initiative %s: %v", path, oid, err)
	}
}

// newestKickoffForm is the latest written brainstorm.json under cwd whose kickoff drafts the initiative, "" when none
// does. One that cannot be read or parsed is logged and passed over: the next turn's end looks again.
func newestKickoffForm(cwd, oid string) string {
	if cwd == "" {
		return ""
	}
	dir := filepath.Join(cwd, brainstormsDir)
	topics, err := os.ReadDir(dir)
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			log.Printf("conductor: listing the brainstorms in %s: %v", dir, err)
		}
		return ""
	}
	newest, newestAt := "", time.Time{}
	for _, topic := range topics {
		path := filepath.Join(dir, topic.Name(), brainstormFileName)
		info, err := os.Stat(path)
		if err != nil || (newest != "" && !info.ModTime().After(newestAt)) {
			continue
		}
		effort, err := kickoffEffort(path)
		if err != nil {
			log.Printf("conductor: reading the brainstorm %s: %v", path, err)
			continue
		}
		if effort == oid {
			newest, newestAt = path, info.ModTime()
		}
	}
	return newest
}

// kickoffEffort is the initiative a brainstorm.json's kickoff drafts, "" for a brainstorm that is no kickoff.
func kickoffEffort(path string) (string, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	var f struct {
		Kickoff *struct {
			Effort string `json:"effort"`
		} `json:"kickoff"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return "", err
	}
	if f.Kickoff == nil {
		return "", nil
	}
	return effortstore.BareOID(f.Kickoff.Effort), nil
}

// attachForm writes path as the tab's session:brainstorm and publishes the tab, unless the tab already names that file.
func attachForm(ctx context.Context, tabORef, path string) error {
	oref, err := waveobj.ParseORef(tabORef)
	if err != nil {
		return err
	}
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, oref.OID)
	if err != nil {
		return err
	}
	if sameFile(tab.Meta.GetString(waveobj.MetaKey_SessionBrainstorm, ""), path) {
		return nil
	}
	if _, err := wstore.UpdateObjectMeta(ctx, oref, waveobj.MetaMapType{waveobj.MetaKey_SessionBrainstorm: path}, false); err != nil {
		return err
	}
	wcore.SendWaveObjUpdate(oref)
	return nil
}

// sameFile compares by file identity: the window's write and this one can spell one path differently.
func sameFile(a, b string) bool {
	ai, err := os.Stat(a)
	if err != nil {
		return false
	}
	bi, err := os.Stat(b)
	return err == nil && os.SameFile(ai, bi)
}
