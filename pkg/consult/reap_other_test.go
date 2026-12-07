//go:build !windows

package consult

import (
	"syscall"
	"testing"
	"time"
)

// alive is whether pid is still running, waiting up to grace for it to go.
func alive(t *testing.T, pid int, grace time.Duration) bool {
	t.Helper()
	deadline := time.Now().Add(grace)
	for syscall.Kill(pid, 0) == nil {
		if time.Now().After(deadline) {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}
