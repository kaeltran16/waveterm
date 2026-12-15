// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package effortauto

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/orchestrate"
)

// CreateBranch makes the initiative branch wave/init-<oid8> from the project's head, checked out in its own tree
// under the engine's worktree root, and returns both.
func CreateBranch(ctx context.Context, projectPath, effortOID string) (branch, tree string, err error) {
	// from the branch it lands into, not the checkout's: a feature branch open there would land with it
	base, err := orchestrate.InitiativeBase(ctx, projectPath)
	if err != nil {
		return "", "", err
	}
	key := orchestrate.InitiativeKey(effortOID)
	tree, err = orchestrate.CreateRunWorktree(ctx, projectPath, key, base)
	if err != nil {
		return "", "", fmt.Errorf("creating the initiative branch: %w", err)
	}
	return "wave/" + key, tree, nil
}

// RemoveBranch removes the initiative's tree and branch: the undo of a hand off that could not be saved.
func RemoveBranch(ctx context.Context, projectPath, effortOID string) error {
	return orchestrate.RemoveRunWorktree(ctx, projectPath, orchestrate.InitiativeKey(effortOID))
}
