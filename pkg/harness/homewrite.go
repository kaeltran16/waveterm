// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package harness

import (
	"fmt"
	"path/filepath"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// HomesReadOnly is whether this wavesrv must leave the harness homes in the user's home dir alone: a snapshot app
// or one started with wavebase.DevNoGlobalInstallVarName runs on a store and vault of its own, while the harness
// homes are the ones the user's real agents read.
func HomesReadOnly() bool {
	return wavebase.IsSnapshot() || wavebase.NoGlobalInstall()
}

// RefuseHomeWrite is why wavesrv may not write or delete path, nil when it may. Only ~/.claude, ~/.codex and ~/.pi
// are refused, so a CLAUDE_CONFIG_DIR pointed at a throwaway dir stays writable. ~/.claude.json is outside them on
// purpose: EnsureClaudeDirTrusted must add a folder there or every claude worker parks on the trust prompt, and the
// claude it starts writes that file itself.
func RefuseHomeWrite(path string) error {
	if !HomesReadOnly() {
		return nil
	}
	home := wavebase.GetHomeDir()
	for _, spec := range specs {
		// the top folder, not ConfigRoot: pi's sessions and settings sit beside its steering file's folder
		root := filepath.Join(home, spec.SteeringRel[0])
		if wavebase.PathInside(root, path) {
			return fmt.Errorf("isolated app: not changing %s, %s belongs to the user's real agents", path, root)
		}
	}
	return nil
}
