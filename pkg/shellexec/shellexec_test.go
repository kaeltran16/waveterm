// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellexec

import (
	"os"
	"os/exec"
	"runtime"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
)

func TestEnsureWshOnPath(t *testing.T) {
	sep := string(os.PathListSeparator)
	bin := "/wave/bin"

	getPath := func(env []string) string {
		for _, kv := range env {
			if name, val, ok := strings.Cut(kv, "="); ok && strings.EqualFold(name, "PATH") {
				return val
			}
		}
		return ""
	}

	t.Run("prepends when missing", func(t *testing.T) {
		ecmd := &exec.Cmd{Env: []string{"WAVETERM_WSHBINDIR=" + bin, "PATH=/usr/bin" + sep + "/bin"}}
		ensureWshOnPath(ecmd)
		want := bin + sep + "/usr/bin" + sep + "/bin"
		if got := getPath(ecmd.Env); got != want {
			t.Fatalf("PATH = %q, want %q", got, want)
		}
	})

	t.Run("idempotent when already present", func(t *testing.T) {
		ecmd := &exec.Cmd{Env: []string{"WAVETERM_WSHBINDIR=" + bin, "PATH=" + bin + sep + "/usr/bin"}}
		ensureWshOnPath(ecmd)
		want := bin + sep + "/usr/bin"
		if got := getPath(ecmd.Env); got != want {
			t.Fatalf("PATH = %q, want %q (should not duplicate)", got, want)
		}
	})

	t.Run("no-op without bin dir", func(t *testing.T) {
		ecmd := &exec.Cmd{Env: []string{"PATH=/usr/bin"}}
		ensureWshOnPath(ecmd)
		if got := getPath(ecmd.Env); got != "/usr/bin" {
			t.Fatalf("PATH = %q, want unchanged", got)
		}
	})

	t.Run("adds PATH when absent", func(t *testing.T) {
		ecmd := &exec.Cmd{Env: []string{"WAVETERM_WSHBINDIR=" + bin}}
		ensureWshOnPath(ecmd)
		if got := getPath(ecmd.Env); got != bin {
			t.Fatalf("PATH = %q, want %q", got, bin)
		}
	})

	t.Run("reaches the PATH a block sets over Path", func(t *testing.T) {
		if runtime.GOOS != "windows" {
			t.Skip("Path and PATH are one variable only on Windows")
		}
		ecmd := &exec.Cmd{Env: []string{"WAVETERM_WSHBINDIR=" + bin, "Path=/usr/bin"}}
		shellutil.UpdateCmdEnv(ecmd, map[string]string{"PATH": "/block/bin"})
		ensureWshOnPath(ecmd)
		// of two entries with one name, a process gets the last
		var seen string
		for _, kv := range ecmd.Env {
			if name, val, _ := strings.Cut(kv, "="); strings.EqualFold(name, "PATH") {
				seen = val
			}
		}
		if want := bin + sep + "/block/bin"; seen != want {
			t.Fatalf("PATH = %q, want %q", seen, want)
		}
	})
}
