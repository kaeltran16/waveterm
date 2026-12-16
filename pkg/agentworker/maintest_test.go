// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// TestMain gives the tests a real wstore in a throwaway data dir, a claude start's folder trust a config of its own,
// and worker worktrees a scratch root of their own.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "agentworker-test-*")
	if err != nil {
		panic(err)
	}
	wavebase.DataHome_VarCache = dir
	if err := wavebase.EnsureWaveDBDir(); err != nil {
		panic(err)
	}
	if err := wstore.InitWStore(); err != nil {
		panic(err)
	}
	jarvis.UseClaudeConfigForTest(filepath.Join(dir, ".claude.json"))
	wavebase.UseScratchRootForTest(filepath.Join(dir, "arc-work"))
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}
