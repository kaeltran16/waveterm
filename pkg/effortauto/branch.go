// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package effortauto

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/orchestrate"
)

// CreateBranch returns the initiative branch wave/init-<oid8> and the tree under the engine's worktree root it is
// checked out in. A branch an earlier hand off left is taken up with its commits; otherwise it is made from the
// project's default branch, and created is true.
func CreateBranch(ctx context.Context, projectPath, effortOID string) (branch, tree string, created bool, err error) {
	// from the branch it lands into, not the checkout's: a feature branch open there would land with it
	base, err := orchestrate.InitiativeBase(ctx, projectPath)
	if err != nil {
		return "", "", false, err
	}
	key := orchestrate.InitiativeKey(effortOID)
	tree, found, err := orchestrate.TakeUpWorktree(ctx, projectPath, key)
	if err != nil {
		return "", "", false, fmt.Errorf("taking up the initiative branch: %w", err)
	}
	if !found {
		if tree, err = orchestrate.CreateRunWorktree(ctx, projectPath, key, base); err != nil {
			return "", "", false, fmt.Errorf("creating the initiative branch: %w", err)
		}
	}
	return "wave/" + key, tree, !found, nil
}

// RemoveBranch removes the initiative's tree and branch: the undo of a hand off or a Continue that created them and
// could not be saved.
func RemoveBranch(ctx context.Context, projectPath, effortOID string) error {
	return orchestrate.RemoveRunWorktree(ctx, projectPath, orchestrate.InitiativeKey(effortOID))
}
