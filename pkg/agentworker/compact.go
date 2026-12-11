package agentworker

import (
	"strings"

	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
)

// CompactMinTokens is the context under which compacting an idle session frees too little to pay for itself: a
// compacted session starts again at ~80k tokens (~20k of it a cached shared prefix), so it breaks even near 92k
const CompactMinTokens = 100_000

// Compact asks a session to compact: over its mod's stream when it holds one, typed as /compact otherwise.
// instructions may be empty for a plain /compact.
func Compact(blockId, instructions string) {
	if agentctl.Send(blockId, agentctl.Msg{Text: strings.TrimSpace("/compact " + instructions), Compact: instructions}) {
		return
	}
	orchestrate.TypeToSession(blockId, strings.TrimSpace("/compact "+instructions))
}
