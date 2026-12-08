// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarviscontinuity

import (
	"os"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wavevault/vaulttest"
)

func TestMain(m *testing.M) {
	code := m.Run()
	vaulttest.Cleanup()
	os.Exit(code)
}
