// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package agentmsg holds what one agent's message to another is made of: the envelope that names its sender,
// and the lock that keeps the receiver from messaging the sender back within the same turn. It imports nothing
// from the engine, so a transcript reader can recognize a message.
package agentmsg

import (
	"fmt"
	"strings"
	"sync"
)

// envelopePrefix opens every agent message. It is plain text because that is the one form that reads the same
// over the control stream, typed into claude, and typed into pi; it also keeps a message from starting with a
// slash, so one agent cannot run a command in another's session.
const envelopePrefix = `[Message from agent "`

// Envelope wraps text in the header that tells the receiver who sent it and that the user did not type it.
func Envelope(senderName, senderTabId, text string) string {
	return fmt.Sprintf("%s%s\" (tab %s), sent with wsh agents send. Not typed by the user. Its sender reads your reply with wsh agents read, so answer here and do not send one back.]\n%s",
		envelopePrefix, senderName, senderTabId, text)
}

// WorkerNotice is the one line a parent receives when a worker it started finishes a turn the parent gave it. It
// carries the envelope's prefix, so a transcript does not count it as the user's words, and names the worker's tab
// so the parent reads the answer itself rather than having it pasted into its context. said is what the user told the
// worker since its last notice, which every notice quotes: the parent would otherwise redo or undo it.
func WorkerNotice(workerName, workerTabId string, said []string) string {
	return workerLine(workerName, workerTabId, said, "It finished the turn you gave it; read its answer with wsh agents read %s")
}

// WorkerExitNotice is the line a parent receives instead when the worker's process exited on its own (a failed
// launch, a crash) before the turn the parent gave it ended.
func WorkerExitNotice(workerName, workerTabId string, said []string) string {
	return workerLine(workerName, workerTabId, said, "Its process exited before the turn you gave it ended; read what it wrote, if anything, with wsh agents read %s")
}

// WorkerStandingByNotice is the line a parent receives when a worker ended the turn it was given but stays running past
// its prompt cache's lifetime on a background task it started. Its usual notice still follows when that task ends.
func WorkerStandingByNotice(workerName, workerTabId string, said []string) string {
	return workerLine(workerName, workerTabId, said, "It ended the turn you gave it, but a background task it started still runs, so it stays running and its usual notice follows when that task ends; read its answer with wsh agents read %s. If that task only waits on a job that runs elsewhere, close it with wsh agents close %[4]s, which stops the task too")
}

func workerLine(workerName, workerTabId string, said []string, body string) string {
	line := fmt.Sprintf("%s%s\" (tab %s), your worker from wsh agents start. Not typed by the user.] "+body,
		envelopePrefix, workerName, workerTabId, workerTabId)
	if words := Quotable(said...); words != "" {
		line += fmt.Sprintf(" (meanwhile the user told it: \"%s\")", words)
	}
	return line
}

// maxSaidLen caps the user's words in a line Arc sends an agent, in runes; the worker's transcript holds the rest.
const maxSaidLen = 1000

// Quotable is the user's messages as one line that fits inside double quotes. A double quote becomes a single one, so
// words that quote a notice cannot be read as the line's own sender.
func Quotable(said ...string) string {
	var msgs []string
	for _, text := range said {
		if text = strings.Join(strings.Fields(text), " "); text != "" {
			msgs = append(msgs, text)
		}
	}
	words := []rune(strings.ReplaceAll(strings.Join(msgs, " · "), `"`, "'"))
	if len(words) > maxSaidLen {
		return string(words[:maxSaidLen-1]) + "…"
	}
	return string(words)
}

// IsAgentMessage reports whether text is an enveloped agent message rather than something a person typed.
func IsAgentMessage(text string) bool {
	return strings.HasPrefix(strings.TrimSpace(text), envelopePrefix)
}

var (
	lockMu sync.Mutex
	// senders is, per block, the blocks that messaged it during its current turn.
	// ponytail: in memory, so a wavesrv restart opens every lock; persist it if loops show up after restarts.
	senders = map[string]map[string]bool{}
)

// NoteSent records that toBlock was messaged by fromBlock.
func NoteSent(fromBlock, toBlock string) {
	lockMu.Lock()
	defer lockMu.Unlock()
	if senders[toBlock] == nil {
		senders[toBlock] = map[string]bool{}
	}
	senders[toBlock][fromBlock] = true
}

// SendBackLocked reports whether fromBlock may not message toBlock: toBlock messaged it, and fromBlock's turn
// has not ended since.
func SendBackLocked(fromBlock, toBlock string) bool {
	lockMu.Lock()
	defer lockMu.Unlock()
	return senders[fromBlock][toBlock]
}

// TurnEnded clears what was recorded for block, whose turn is over.
func TurnEnded(block string) {
	lockMu.Lock()
	defer lockMu.Unlock()
	delete(senders, block)
}
