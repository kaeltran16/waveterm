// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// TestMain gives the tests a real wstore, effort store and claude config in a throwaway data dir, so they never write
// into the user's vault or trust a temp folder in the user's claude config.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "conductor-test-*")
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
	effortstore.UseRootForTest(filepath.Join(dir, "vault"))
	jarvis.UseClaudeConfigForTest(filepath.Join(dir, ".claude.json"))
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}
