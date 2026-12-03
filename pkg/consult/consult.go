// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Package consult runs a one-shot, headless CLI agent (claude -p / codex exec) and returns
// its reply. It is the backend primitive behind the Channels "ask @runtime" gesture and the future
// orchestrator's review tool. This file holds the pure (process-free) parts: the per-runtime argv map
// and the capped-context prompt builder.

package consult

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/harness"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wconfig"
)

const (
	MaxContextMessages = 20
	maxContextChars    = 4000
)

// apiBackend runs a model call over an HTTP API instead of a local CLI process.
type apiBackend interface {
	Run(ctx context.Context, spec RuntimeSpec, prompt string, emit func(string)) (string, error)
}

// ParsedEvent is one decoded JSONL event from a runtime's stream. Text carries reply text (empty for
// non-reply events), Complete marks a runtime's settlement/completion signal (pi agent_settled), and
// Err surfaces a runtime-reported assistant error. At most one of Text/Complete/Err is meaningful.
type ParsedEvent struct {
	Text     string
	Complete bool
	Err      error
}

// RuntimeSpec is how to invoke a runtime in one-shot/print mode.
//
// Output handling (see Run in exec.go):
//   - ParseLine != nil => the CLI emits JSONL events on stdout; scan line-by-line and emit the text
//     each reply event carries. This is real incremental streaming (claude stream-json, codex --json).
//   - UsePty => the CLI only renders to a terminal and drops stdout under a pipe/subprocess. Spawn it
//     under a pty and clean the TUI stream.
//   - neither => read raw stdout chunks verbatim (used by tests / plain tools).
//
// PromptViaStdin true => pipe the prompt over stdin; false => append it as the final positional arg.
// pty mode cannot easily feed stdin, so pty runtimes pass the prompt positionally.
type RuntimeSpec struct {
	Bin            string
	BaseArgs       []string
	PromptViaStdin bool
	UsePty         bool
	ParseLine      func(line []byte) ParsedEvent
	Env            []string   // KEY=value entries added to the inherited environment
	ApiBackend     apiBackend // if set, Run() calls the API instead of shelling out
	Model          string     // model id for API backends
}

// PromptCacheTTLEnv sets a claude session's prompt cache lifetime. On a subscription claude defaults to 1h,
// whose writes cost 2x input against 1.25x for 5m. A session that runs its turns back to back and exits never
// uses the hour: measured 2026-10-30 over 21 days, 5m made those sessions 12-27% cheaper, and a session a
// person drives 0.4% dearer, since its reading pauses re-write the context.
const PromptCacheTTLEnv = "CLAUDE_CODE_PROMPT_CACHE_TTL"

// ShortSessionCacheTTL is the PromptCacheTTLEnv value for a session no person pauses in.
const ShortSessionCacheTTL = "5m"

// LongSessionCacheTTL is the PromptCacheTTLEnv value for a session that waits past ShortSessionCacheTTL between turns:
// a conductor waits on runs, which outlast 5m, so on the short TTL every wake re-wrote its whole context.
const LongSessionCacheTTL = "1h"

// LongSessionCacheLife is LongSessionCacheTTL as a duration.
var LongSessionCacheLife = func() time.Duration {
	d, err := time.ParseDuration(LongSessionCacheTTL)
	if err != nil {
		panic("consult.LongSessionCacheTTL is not a duration: " + err.Error())
	}
	return d
}()

// runtimeSpecs is keyed by the FE Runtime identifier.
//
// Why each streams the way it does (verified 2026-07-01 by reproducing the exact invocations):
//   - claude/codex plain modes write progress to stderr and only the final answer to stdout at the
//     very end — no incremental streaming. Their JSONL modes (--output-format stream-json / --json)
//     emit structured reply events on stdout as they go, so we parse those.
var runtimeSpecs = map[string]RuntimeSpec{
	"claude":     {Bin: "claude", BaseArgs: []string{"-p", "--output-format", "stream-json", "--verbose"}, PromptViaStdin: true, ParseLine: claudeParseLine, Env: []string{PromptCacheTTLEnv + "=" + ShortSessionCacheTTL}},
	"codex":      {Bin: "codex", BaseArgs: []string{"exec", "--json"}, PromptViaStdin: true, ParseLine: codexParseLine},
	"pi":         {Bin: "pi", BaseArgs: []string{"--mode", "json", "--no-session", "--no-extensions"}, PromptViaStdin: false, ParseLine: piParseLine},
	"openrouter": {ApiBackend: &openrouterBackend{}},
}

// codexParseLine extracts assistant text from a `codex exec --json` JSONL event. The reply arrives as
// item.completed events whose item.type is "agent_message"; reasoning/thread/turn events are skipped.
func codexParseLine(line []byte) ParsedEvent {
	var ev struct {
		Type string `json:"type"`
		Item struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"item"`
	}
	if json.Unmarshal(line, &ev) != nil {
		return ParsedEvent{}
	}
	if ev.Type == "item.completed" && ev.Item.Type == "agent_message" && ev.Item.Text != "" {
		return ParsedEvent{Text: ev.Item.Text}
	}
	return ParsedEvent{}
}

// claudeParseLine extracts assistant text from a `claude -p --output-format stream-json` JSONL event.
// The reply arrives as assistant events carrying text content blocks; system/hook/init, rate-limit,
// and the redundant final result events are skipped (accumulating assistant text is the reply).
func claudeParseLine(line []byte) ParsedEvent {
	var ev struct {
		Type    string `json:"type"`
		Message struct {
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal(line, &ev) != nil {
		return ParsedEvent{}
	}
	if ev.Type != "assistant" {
		return ParsedEvent{}
	}
	var b strings.Builder
	for _, c := range ev.Message.Content {
		if c.Type == "text" {
			b.WriteString(c.Text)
		}
	}
	if b.Len() == 0 {
		return ParsedEvent{}
	}
	return ParsedEvent{Text: b.String()}
}

// piParseLine extracts Pi's stream from a `pi --mode json --no-session --no-extensions` session.
// Assistant text arrives in message_end events with text content blocks; the final agent_settled
// event marks completion, and a message_end with stopReason "error" carries the failure message.
func piParseLine(line []byte) ParsedEvent {
	var ev struct {
		Type    string `json:"type"`
		Message struct {
			Role         string `json:"role"`
			StopReason   string `json:"stopReason"`
			ErrorMessage string `json:"errorMessage"`
			Content      []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"message"`
	}
	if err := json.Unmarshal(line, &ev); err != nil {
		return ParsedEvent{}
	}
	if ev.Type == "agent_settled" {
		return ParsedEvent{Complete: true}
	}
	if ev.Type != "message_end" || ev.Message.Role != "assistant" {
		return ParsedEvent{}
	}
	if ev.Message.StopReason == "error" {
		return ParsedEvent{Err: fmt.Errorf("Pi assistant error: %s", ev.Message.ErrorMessage)}
	}
	var text strings.Builder
	for _, block := range ev.Message.Content {
		if block.Type == "text" {
			text.WriteString(block.Text)
		}
	}
	return ParsedEvent{Text: text.String()}
}

// SpecFor resolves a one-shot runtime spec, falling back to the shared harness catalog for the
// executable name. The OpenRouter entry is API-only and stays out of the catalog.
func SpecFor(runtime string) (RuntimeSpec, bool) {
	spec, ok := runtimeSpecs[runtime]
	if !ok {
		return RuntimeSpec{}, false
	}
	if h, found := harness.Lookup(runtime); found {
		spec.Bin = h.Bin
	}
	return spec, true
}

// Tier is the model class for a one-shot call, ordered by task difficulty: cheap for mechanical
// grunt work, mid for bounded work whose prose a human reads, capable for open-ended synthesis.
// TierCapable deliberately adds no --model flag — it keeps whatever default the operator configured
// for the CLI, which is exactly what every call did before tiering existed, so selecting it
// explicitly is a no-op rather than a downgrade.
type Tier string

const (
	TierCapable Tier = "capable"
	TierMid     Tier = "mid"
	TierCheap   Tier = "cheap"
)

// The claude aliases each tier selects. Exported so callers that need the alias itself rather than a
// tiered spec (runroute pins a route's model by alias) share these definitions instead of re-hardcoding
// the strings.
const (
	// CheapModel is the cheap tier's alias. Haiku 4.5 is the cheapest current alias (~1/5 of Opus
	// per input token). Note "fable" is not a small model despite the naming — Claude Fable 5 prices
	// above Opus — so it is the wrong alias for a cost-driven tier.
	CheapModel = "haiku"
	// MidModel is the mid tier's alias: bounded, grounded work where a cheap model's mistakes would
	// be visible to the human reading the output, but the operator's default (Opus-class) is more
	// than the task needs.
	MidModel = "sonnet"
)

// modelForTier maps a tier to its claude --model alias. TierCapable maps to "" on purpose: passing
// no flag is what keeps the operator's configured default (see Tier).
func modelForTier(tier Tier) string {
	switch tier {
	case TierCheap:
		return CheapModel
	case TierMid:
		return MidModel
	default:
		return ""
	}
}

// SpecForTier resolves a runtime spec with the tier's model selection applied.
// For claude, it appends a --model alias to BaseArgs. pi/codex keep their own default.
// For openrouter, every tier sets spec.Model to the one configured model.
// Other runtimes are returned unchanged.
func SpecForTier(runtime string, tier Tier) (RuntimeSpec, bool) {
	spec, ok := SpecFor(runtime)
	if !ok {
		return spec, false
	}
	if runtime == "openrouter" {
		spec.Model = OpenrouterCheapModel()
		return spec, true
	}
	// pi takes no tier model: its ids are provider-namespaced, so a bare id is ambiguous across every
	// authenticated provider and pi refuses it. Tiered pi calls run on pi's own configured default.
	if runtime == "pi" {
		return spec, true
	}
	model := modelForTier(tier)
	if model == "" || runtime != "claude" {
		return spec, ok
	}
	spec.BaseArgs = append(append([]string{}, spec.BaseArgs...), "--model", model)
	return spec, true
}

// HeadlessRuntime returns the runtime the background AI features (gatekeeper, recall, gardener,
// pi titles, ...) use for one-shot consults. The headless:runtime setting is the single source of
// truth; an empty or unknown value falls back to openrouter because these features run unattended —
// a misconfigured value must degrade to the known default, never silently disable the feature.
func HeadlessRuntime() string {
	configured := wconfig.GetWatcher().GetFullConfig().Settings.HeadlessRuntime
	return resolveHeadlessRuntime(configured)
}

func resolveHeadlessRuntime(configured string) string {
	if configured == "" {
		return "openrouter"
	}
	if _, ok := SpecFor(configured); !ok {
		log.Printf("[consult] headless runtime %q not recognized, falling back to openrouter\n", configured)
		return "openrouter"
	}
	return configured
}

// HeadlessSpecForTier resolves a spec for the configured headless runtime at the given tier. Every
// background AI feature calls this instead of hardcoding a runtime, so the headless:runtime setting
// is honored uniformly. Tier→model mapping is SpecForTier's job: openrouter sets Model from the
// configured tier IDs, claude appends a --model alias, pi/codex use the harness's own default.
func HeadlessSpecForTier(tier Tier) (RuntimeSpec, bool) {
	return headlessSpecForTier(HeadlessRuntime(), tier)
}

// headlessClaudeArgs trims a headless claude consult to a bare one-shot answer: it calls no tool, MCP server or
// skill, and their listings are ~24k of its ~39k startup tokens (measured 2026-11-13). --tools is variadic, so a
// flag must follow it.
var headlessClaudeArgs = []string{"--tools", "", "--strict-mcp-config", "--disable-slash-commands"}

func headlessSpecForTier(runtime string, tier Tier) (RuntimeSpec, bool) {
	spec, ok := SpecForTier(runtime, tier)
	if ok && runtime == "claude" {
		spec.BaseArgs = append(append([]string{}, spec.BaseArgs...), headlessClaudeArgs...)
	}
	return spec, ok
}

// OperatorPrinciples returns the operator's global ~/.claude/CLAUDE.md, or "" if there is none. A
// missing file is normal (not every operator keeps global principles); only a real read error propagates.
func OperatorPrinciples() (string, error) {
	path := filepath.Join(wavebase.GetHomeDir(), ".claude", "CLAUDE.md")
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// BuildPrompt folds a capped tail of channel history into the user's prompt as context, and — when
// principles is non-empty — prepends the operator's global principles verbatim (not capped: truncating
// a principles document mid-sentence would mislead the consulted agent).
func BuildPrompt(history []waveobj.ChannelMessage, userPrompt, principles string) string {
	start := 0
	if len(history) > MaxContextMessages {
		start = len(history) - MaxContextMessages
	}
	var b strings.Builder
	for _, m := range history[start:] {
		b.WriteString(m.Author)
		b.WriteString(": ")
		b.WriteString(m.Text)
		b.WriteByte('\n')
	}
	ctxStr := b.String()
	if len(ctxStr) > maxContextChars {
		ctxStr = ctxStr[len(ctxStr)-maxContextChars:]
		if i := strings.IndexByte(ctxStr, '\n'); i >= 0 {
			ctxStr = ctxStr[i+1:] // drop the partial leading line after slicing
		}
	}
	var body string
	if strings.TrimSpace(ctxStr) == "" {
		body = userPrompt
	} else {
		body = "Recent channel conversation for context:\n" + ctxStr + "\nRequest:\n" + userPrompt
	}
	if strings.TrimSpace(principles) != "" {
		return "Operator principles (follow these):\n" + principles + "\n\n" + body
	}
	return body
}
