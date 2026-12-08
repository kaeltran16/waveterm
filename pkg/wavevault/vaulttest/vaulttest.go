// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package vaulttest opens test vaults by copying one vault built per test process: a fresh vault costs a
// git init and its identity config (two to four git launches), a copy only a few small files.
package vaulttest

import (
	"context"
	"os"
	"sync"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wavevault"
)

var template struct {
	once sync.Once
	dir  string
	err  error
}

// Open opens a vault in a new temp dir of t, the same vault wavevault.OpenVaultAtForTest builds there. The
// template is built in the first caller's environment, so a package that changes git's config does so before
// its tests run (in TestMain).
func Open(t testing.TB) *wavevault.Vault {
	t.Helper()
	template.once.Do(func() {
		template.dir, template.err = os.MkdirTemp("", "vaulttest-template-*")
		if template.err == nil {
			_, template.err = wavevault.OpenVaultAtForTest(context.Background(), template.dir)
		}
	})
	if template.err != nil {
		t.Fatalf("building the vault template: %v", template.err)
	}
	root := t.TempDir()
	if err := os.CopyFS(root, os.DirFS(template.dir)); err != nil {
		t.Fatalf("copying the vault template: %v", err)
	}
	v, err := wavevault.OpenVaultAtForTest(context.Background(), root)
	if err != nil {
		t.Fatalf("opening the vault copy: %v", err)
	}
	return v
}

// Cleanup removes the template; call it from TestMain after m.Run.
func Cleanup() {
	if template.dir != "" {
		os.RemoveAll(template.dir)
	}
}
