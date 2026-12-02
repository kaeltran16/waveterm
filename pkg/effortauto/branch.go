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
	head, err := orchestrate.ProjectHeadCommit(ctx, projectPath)
	if err != nil {
		return "", "", fmt.Errorf("reading the head of %s: %w", projectPath, err)
	}
	key := orchestrate.InitiativeKey(effortOID)
	tree, err = orchestrate.CreateRunWorktree(ctx, projectPath, key, head)
	if err != nil {
		return "", "", fmt.Errorf("creating the initiative branch: %w", err)
	}
	return "wave/" + key, tree, nil
}

// RemoveBranch removes the initiative's tree and branch: the undo of a hand off that could not be saved.
func RemoveBranch(ctx context.Context, projectPath, effortOID string) error {
	return orchestrate.RemoveRunWorktree(ctx, projectPath, orchestrate.InitiativeKey(effortOID))
}
