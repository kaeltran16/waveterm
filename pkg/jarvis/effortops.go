// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Effort mutation logic, pure and DB-free: each op is validated, then applied, in turn. The handler
// wraps this in effortstore.Update so a rejected batch never touches the store.
//
// It lives here rather than in jarvisstate because both the engine and the wsh CLI reach it; wsh builds
// with CGO_ENABLED=0, so keep this file's imports to waveobj, wshrpc and the standard library.

package jarvis

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

var effortChunkStatuses = map[string]bool{
	"pending": true, "active": true, "done": true, "deferred": true, "blocked": true, "skipped": true,
}

// WakeLayout is how a chunk's wake time prints, and the most precise form `wsh effort chunk wake --at` reads
const WakeLayout = "2006-01-02 15:04"

var effortStatuses = map[string]bool{"active": true, "paused": true, "done": true, "archived": true}

// delta-event kinds only; renames/moves/owner/remove/link are trail-only by design (the delta is
// "what changed that matters", the trail is the full record).
var effortEventKinds = map[string]bool{
	"effort-created": true, "chunk-done": true, "chunk-added": true,
	"chunk-status": true, "effort-status": true, "effort-note": true,
}

// The events Arc itself records on an autonomous initiative, for its timeline: what is not kept after the fact
// otherwise. The briefing's Timeline and Delta leave them out (IsInitiativeEvent), so History counts what it did.
const (
	EffortEvent_AutoPaused      = "auto-paused"
	EffortEvent_AutoResumed     = "auto-resumed"
	EffortEvent_AutoStopped     = "auto-stopped"     // a stop outside the check-in
	EffortEvent_AutoContinued   = "auto-continued"   // text what to do next, "" when the user gave none
	EffortEvent_CheckInRaised   = "checkin-raised"   // text "<baseline> <total>"
	EffortEvent_CheckInAnswered = "checkin-answered" // text "keep going", "stop" or "cleared"
	EffortEvent_WorkerStarted   = "worker-started"   // text "<tabId> <worker name>"
	EffortEvent_WorkerEnded     = "worker-ended"     // text WorkerEndedText; label the chunk it was attached to
	EffortEvent_WorkerAnswered  = "worker-answered"  // text WorkerAnsweredText; label the chunk it is attached to
)

// a worker-ended event's outcome: its turn settled and its notice was delivered or held, its process exited on its
// own before its turn settled, its parent was gone, or its tab closed before any of those
const (
	WorkerEnd_Done     = "done"
	WorkerEnd_Exited   = "exited"
	WorkerEnd_Orphaned = "orphaned"
	WorkerEnd_Closed   = "closed"
)

// workerEndReasonMax caps, in runes, the answer line a worker-ended event carries
const workerEndReasonMax = 200

var initiativeEventKinds = map[string]bool{
	EffortEvent_AutoPaused: true, EffortEvent_AutoResumed: true, EffortEvent_CheckInRaised: true,
	EffortEvent_AutoStopped: true, EffortEvent_AutoContinued: true,
	EffortEvent_CheckInAnswered: true, EffortEvent_WorkerStarted: true, EffortEvent_WorkerEnded: true,
	EffortEvent_WorkerAnswered: true,
}

// IsInitiativeEvent reports one of the event kinds Arc records for an initiative's timeline.
func IsInitiativeEvent(kind string) bool { return initiativeEventKinds[kind] }

// RecordInitiativeEvent appends one of those events to e.
func RecordInitiativeEvent(e *waveobj.Effort, kind, label, text string, now int64) {
	e.Events = append(e.Events, waveobj.EffortEvent{Ts: now, Kind: kind, Label: label, Text: text})
}

// firstLineCapped is the first non-empty line of s, capped at workerEndReasonMax runes.
func firstLineCapped(s string) string {
	line := strings.TrimSpace(s)
	if i := strings.IndexByte(line, '\n'); i >= 0 {
		line = strings.TrimSpace(line[:i])
	}
	if r := []rune(line); len(r) > workerEndReasonMax {
		line = string(r[:workerEndReasonMax-1]) + "…"
	}
	return line
}

// WorkerEndedText is a worker-ended event's text: the worker's tab and outcome, then " · " and the first line of its
// answer when it has one.
func WorkerEndedText(tabId, outcome, answer string) string {
	text := tabId + " " + outcome
	if reason := firstLineCapped(answer); reason != "" {
		text += " · " + reason
	}
	return text
}

// WorkerAnsweredText is a worker-answered event's text: the worker's tab, then the first line of what its conductor sent.
func WorkerAnsweredText(tabId, sent string) string {
	return tabId + " " + firstLineCapped(sent)
}

// WorkerEndRecorded reports whether the newest end-or-answer event of the worker in tabId is its worker-ended: a
// worker's end is recorded once per turn its conductor answered, so an answer reopens it.
func WorkerEndRecorded(e *waveobj.Effort, tabId string) bool {
	for i := len(e.Events) - 1; i >= 0; i-- {
		ev := e.Events[i]
		if (ev.Kind == EffortEvent_WorkerEnded || ev.Kind == EffortEvent_WorkerAnswered) && strings.HasPrefix(ev.Text, tabId+" ") {
			return ev.Kind == EffortEvent_WorkerEnded
		}
	}
	return false
}

// ResolveChunkIndex resolves a chunk ref (exact label, or 1-based index string) to a 0-based index.
// A ref that is a valid integer is treated as an index; otherwise it must match one label exactly.
func ResolveChunkIndex(e *waveobj.Effort, ref string) (int, error) {
	if ref == "" {
		return -1, fmt.Errorf("EC-UNKNOWN-CHUNK: empty chunk ref")
	}
	if idx, err := strconv.Atoi(ref); err == nil {
		if idx < 1 || idx > len(e.Chunks) {
			return -1, fmt.Errorf("EC-UNKNOWN-CHUNK: chunk index %d out of range (1..%d)", idx, len(e.Chunks))
		}
		return idx - 1, nil
	}
	for i, c := range e.Chunks {
		if c.Label == ref {
			return i, nil
		}
	}
	return -1, fmt.Errorf("EC-UNKNOWN-CHUNK: no chunk named %q (labels: %s)", ref, chunkLabels(e))
}

func chunkLabels(e *waveobj.Effort) string {
	labels := make([]string, 0, len(e.Chunks))
	for _, c := range e.Chunks {
		labels = append(labels, c.Label)
	}
	return strings.Join(labels, ", ")
}

// NoteAuthor is who the notes a batch appends are attributed to. The zero value writes no author.
type NoteAuthor struct {
	Who     string // "you" | "agent" | ""
	Session string // "agent:<tabid>"
	Run     string // "run:<oid>"
}

func chunkNote(e *waveobj.Effort, idx int, text string, now int64, by NoteAuthor) {
	e.Chunks[idx].Notes = append(e.Chunks[idx].Notes, waveobj.EffortNote{
		Ts: now, Text: text, Author: by.Who, Session: by.Session, Run: by.Run,
	})
	e.Chunks[idx].UpdatedTs = now
}

const statusReasonSep = " · "

// statusNote is the trail note of a chunk's change to status, with the reason it was given, if any.
func statusNote(status, reason string) string {
	text := "marked " + status
	if reason != "" {
		text += statusReasonSep + reason
	}
	return text
}

// StatusReason is the reason text gives for a change to status, "" when it gives none or is another note.
func StatusReason(text, status string) string {
	if reason, ok := strings.CutPrefix(text, statusNote(status, "")+statusReasonSep); ok {
		return reason
	}
	return ""
}

func effortNote(e *waveobj.Effort, text string, now int64) {
	e.Notes = append(e.Notes, waveobj.EffortNote{Ts: now, Text: text})
}

func effortEvent(e *waveobj.Effort, kind, label, text string, now int64) {
	if !effortEventKinds[kind] {
		return // trail-only mutation
	}
	e.Events = append(e.Events, waveobj.EffortEvent{Ts: now, Kind: kind, Label: label, Text: text})
}

// resolveNote finds the note an editNote/removeNote names. At is its 1-based place in the chunk's trail
// and NoteTs the stamp the caller last saw there; both must agree, because one batch can stamp several
// notes with the same ts and an index alone goes stale the moment the trail changes.
func resolveNote(c waveobj.EffortChunk, op wshrpc.EffortOp) (int, error) {
	at := derefAt(op.At)
	if at < 1 || at > len(c.Notes) {
		return -1, fmt.Errorf("EC-INVALID-INDEX: note %d out of range (1..%d)", at, len(c.Notes))
	}
	if c.Notes[at-1].Ts != op.NoteTs {
		return -1, fmt.Errorf("EC-STALE-NOTE: note %d on %q changed since it was read", at, c.Label)
	}
	return at - 1, nil
}

// noteEvent is the effort-note event a chunk note was written with (appendNote writes both with one
// stamp and one text), so the feed, which reads events, stays in step with the chunk's trail.
func noteEvent(e *waveobj.Effort, label string, n waveobj.EffortNote) int {
	for i, ev := range e.Events {
		if ev.Kind == "effort-note" && ev.Ts == n.Ts && ev.Label == label && ev.Text == n.Text {
			return i
		}
	}
	return -1
}

// preArchiveStatus is the status an unarchive restores. Archiving does not record what it replaced,
// but the event log already has it: the last effort-status before the archive is where the effort
// came from. Trailing archive events are skipped so a second archive cycle does not read its own
// restore as the answer. Falls back to active — an effort archived straight from creation has no
// earlier status event to find.
func preArchiveStatus(e *waveobj.Effort) string {
	seenArchived := false
	for i := len(e.Events) - 1; i >= 0; i-- {
		ev := e.Events[i]
		if ev.Kind != "effort-status" {
			continue
		}
		if ev.Text == "archived" {
			seenArchived = true
			continue
		}
		if seenArchived {
			return ev.Text
		}
	}
	return "active"
}

// noteSuffix appends the batch note to effort-trail stamps; chunk ops fold it into their own text.
func noteSuffix(cmdNote string) string {
	if cmdNote == "" {
		return ""
	}
	return " · " + cmdNote
}

// ApplyEffortOps validates and applies the ops in order, each against e as the earlier ops left it, so
// the batch as a whole keeps every invariant a single op does. On any failure nothing is applied (the
// caller runs this inside a store transaction for atomicity). cmdNote is appended to the affected trail
// as the batch's note when an op carries no note of its own.
func ApplyEffortOps(e *waveobj.Effort, ops []wshrpc.EffortOp, cmdNote string, now int64) error {
	return ApplyEffortOpsAs(e, ops, cmdNote, now, NoteAuthor{})
}

// ApplyEffortOpsAs is ApplyEffortOps with every chunk note the batch appends attributed to by.
func ApplyEffortOpsAs(e *waveobj.Effort, ops []wshrpc.EffortOp, cmdNote string, now int64, by NoteAuthor) error {
	// the batch runs on a copy, written back only when every op passed; the ops mutate these slices in place
	orig := e
	work := *e
	e = &work
	e.Chunks = slices.Clone(e.Chunks)
	for i := range e.Chunks {
		e.Chunks[i].Notes = slices.Clone(e.Chunks[i].Notes)
		e.Chunks[i].WorkRefs = slices.Clone(e.Chunks[i].WorkRefs)
	}
	e.Notes = slices.Clone(e.Notes)
	e.Events = slices.Clone(e.Events)
	for _, op := range ops {
		// ---- validate, against e as the earlier ops left it ----
		switch op.Op {
		case "rename":
			if strings.TrimSpace(op.Title) == "" {
				return fmt.Errorf("EC-INVALID-TITLE: title cannot be empty")
			}
		case "setStatus":
			if !effortStatuses[op.Status] {
				return fmt.Errorf("EC-INVALID-STATUS: %q not one of active|paused|done|archived", op.Status)
			}
		case "unarchive":
			if e.Status != "archived" {
				return fmt.Errorf("EC-NOT-ARCHIVED: effort is %s, not archived", e.Status)
			}
		case "addChunk":
			label := strings.TrimSpace(op.Label)
			if label == "" {
				return fmt.Errorf("EC-INVALID-LABEL: chunk label cannot be empty")
			}
			for _, c := range e.Chunks {
				if c.Label == label {
					return fmt.Errorf("EC-DUPLICATE-LABEL: chunk %q already exists", label)
				}
			}
			if op.At != nil && (*op.At < 1 || *op.At > len(e.Chunks)+1) {
				return fmt.Errorf("EC-INVALID-INDEX: at %d out of range", *op.At)
			}
		case "removeChunk":
			if _, err := ResolveChunkIndex(e, op.Chunk); err != nil {
				return err
			}
			if len(e.Chunks) == 1 {
				return fmt.Errorf("EC-LAST-CHUNK: cannot remove the last chunk")
			}
		case "renameChunk", "moveChunk", "setChunkStatus", "setChunkStage", "setOwner", "setChunkWake":
			if _, err := ResolveChunkIndex(e, op.Chunk); err != nil {
				return err
			}
			switch op.Op {
			case "setChunkStatus":
				if !effortChunkStatuses[op.Status] {
					return fmt.Errorf("EC-INVALID-STATUS: %q not one of pending|active|done|deferred|blocked|skipped", op.Status)
				}
			case "renameChunk":
				if strings.TrimSpace(op.Label) == "" {
					return fmt.Errorf("EC-INVALID-LABEL: chunk label cannot be empty")
				}
				for _, c := range e.Chunks {
					if c.Label == op.Label && op.Chunk != op.Label {
						return fmt.Errorf("EC-DUPLICATE-LABEL: chunk %q already exists", op.Label)
					}
				}
			case "moveChunk":
				if op.At == nil || *op.At < 1 || *op.At > len(e.Chunks) {
					return fmt.Errorf("EC-INVALID-INDEX: at %d out of range", derefAt(op.At))
				}
			case "setChunkWake":
				if op.WakeTs < 0 {
					return fmt.Errorf("EC-INVALID-WAKE: wake time %d is negative", op.WakeTs)
				}
				// only a conductor is woken; on an ordinary initiative the wake would sit set and never fire
				if op.WakeTs > 0 && e.Autonomy == nil {
					return fmt.Errorf("EC-AUTO-WAKE: a chunk wake fires only on an autonomous initiative, and this one is ordinary")
				}
			}
		case "reopen":
			idx, err := ResolveChunkIndex(e, op.Chunk)
			if err != nil {
				return err
			}
			if e.Chunks[idx].Status != "done" {
				return fmt.Errorf("EC-INVALID-STATUS: reopen requires a done chunk, %q is %s", op.Chunk, e.Chunks[idx].Status)
			}
		case "appendNote":
			if _, err := ResolveChunkIndex(e, op.Chunk); err != nil {
				return err
			}
			if strings.TrimSpace(op.Note) == "" && strings.TrimSpace(cmdNote) == "" {
				return fmt.Errorf("EC-EMPTY-NOTE: note text is empty")
			}
		case "editNote", "removeNote":
			idx, err := ResolveChunkIndex(e, op.Chunk)
			if err != nil {
				return err
			}
			if _, err := resolveNote(e.Chunks[idx], op); err != nil {
				return err
			}
			if op.Op == "editNote" && strings.TrimSpace(op.Note) == "" {
				return fmt.Errorf("EC-EMPTY-NOTE: note text is empty")
			}
		case "setProject", "setTicket", "link", "advance":
			// no chunk-level validation
		case "attachWork":
			if op.Kind != "run" && op.Kind != "agent" {
				return fmt.Errorf("EC-INVALID-KIND: %q not one of run|agent", op.Kind)
			}
			if strings.TrimSpace(op.ORef) == "" {
				return fmt.Errorf("EC-INVALID-OREF: oref cannot be empty")
			}
			idx, err := ResolveChunkIndex(e, op.Chunk)
			if err != nil {
				return err
			}
			for i, c := range e.Chunks {
				if i == idx {
					continue
				}
				for _, w := range c.WorkRefs {
					if w.ORef == op.ORef {
						return fmt.Errorf("EC-REF-ALREADY-ATTACHED: %s is already attached to chunk %q", op.ORef, c.Label)
					}
				}
			}
		case "detachWork":
			if strings.TrimSpace(op.ORef) == "" {
				return fmt.Errorf("EC-INVALID-OREF: oref cannot be empty")
			}
			if op.Chunk != "" {
				if _, err := ResolveChunkIndex(e, op.Chunk); err != nil {
					return err
				}
			}
		default:
			return fmt.Errorf("EC-UNKNOWN-OP: %q", op.Op)
		}

		// ---- apply ----
		note := op.Note
		if note == "" {
			note = cmdNote
		}
		switch op.Op {
		case "rename":
			e.Title = op.Title
			effortNote(e, "renamed to "+op.Title+noteSuffix(cmdNote), now)
		case "setProject":
			e.Project = op.Project
			effortNote(e, "project set to "+orNone(op.Project)+noteSuffix(cmdNote), now)
		case "setTicket":
			// the copy describes the old key; drawn for the new one it would show another ticket
			if !strings.EqualFold(strings.TrimSpace(op.Ticket), strings.TrimSpace(e.Ticket)) {
				e.Jira = nil
			}
			e.Ticket = op.Ticket
			effortNote(e, "ticket set to "+orNone(op.Ticket)+noteSuffix(cmdNote), now)
		case "setStatus":
			e.Status = op.Status
			effortNote(e, "effort "+op.Status+noteSuffix(cmdNote), now)
			effortEvent(e, "effort-status", "", op.Status, now)
		case "unarchive":
			prev := preArchiveStatus(e)
			e.Status = prev
			effortNote(e, "effort unarchived to "+prev+noteSuffix(cmdNote), now)
			effortEvent(e, "effort-status", "", prev, now)
		case "link":
			e.ParentOID = op.ParentOID
			effortNote(e, "linked to parent "+orNone(op.ParentOID)+noteSuffix(cmdNote), now)
		case "addChunk":
			idx := len(e.Chunks)
			if op.At != nil {
				idx = *op.At - 1
			}
			c := waveobj.EffortChunk{Label: op.Label, Status: "pending", Stage: strings.TrimSpace(op.Stage), Owner: op.Owner, UpdatedTs: now}
			e.Chunks = append(e.Chunks[:idx], append([]waveobj.EffortChunk{c}, e.Chunks[idx:]...)...)
			effortNote(e, "chunk added: "+op.Label+noteSuffix(cmdNote), now)
			effortEvent(e, "chunk-added", op.Label, "", now)
		case "removeChunk":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			label := e.Chunks[idx].Label
			e.Chunks = append(e.Chunks[:idx], e.Chunks[idx+1:]...)
			effortNote(e, "chunk removed: "+label+noteSuffix(cmdNote), now)
		case "renameChunk":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			old := e.Chunks[idx].Label
			e.Chunks[idx].Label = op.Label
			chunkNote(e, idx, "renamed from "+old, now, by)
		case "moveChunk":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			c := e.Chunks[idx]
			e.Chunks = append(e.Chunks[:idx], e.Chunks[idx+1:]...)
			at := *op.At - 1
			e.Chunks = append(e.Chunks[:at], append([]waveobj.EffortChunk{c}, e.Chunks[at:]...)...)
			chunkNote(e, at, "moved to position "+strconv.Itoa(*op.At), now, by)
		case "setChunkStatus":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			doneAgain := op.Status == "done" && e.Chunks[idx].Status == "done"
			e.Chunks[idx].Status = op.Status
			chunkNote(e, idx, statusNote(op.Status, note), now, by)
			kind := "chunk-status"
			if op.Status == "done" {
				kind = "chunk-done"
			}
			// the engine ticks a chunk when its run lands and the conductor ticks it again; History counts finishes
			if !doneAgain {
				effortEvent(e, kind, e.Chunks[idx].Label, note, now)
			}
		case "appendNote":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			chunkNote(e, idx, note, now, by)
			effortEvent(e, "effort-note", e.Chunks[idx].Label, note, now)
		case "editNote":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			ni, err := resolveNote(e.Chunks[idx], op)
			if err != nil {
				return err
			}
			// no trail stamp: this edits the trail itself, and a note about a note says nothing
			n := &e.Chunks[idx].Notes[ni]
			text := strings.TrimSpace(op.Note)
			if ev := noteEvent(e, e.Chunks[idx].Label, *n); ev >= 0 {
				e.Events[ev].Text = text
			}
			n.Text = text
			n.Edited = true
			e.Chunks[idx].UpdatedTs = now
		case "removeNote":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			ni, err := resolveNote(e.Chunks[idx], op)
			if err != nil {
				return err
			}
			c := &e.Chunks[idx]
			if ev := noteEvent(e, c.Label, c.Notes[ni]); ev >= 0 {
				e.Events = append(e.Events[:ev], e.Events[ev+1:]...)
			}
			c.Notes = append(c.Notes[:ni], c.Notes[ni+1:]...)
			c.UpdatedTs = now
		case "setChunkStage":
			// trail-only, like rename/move/owner: a stage is a grouping label, so changing it moves
			// nothing and completes nothing. The delta stays "what changed that matters".
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			e.Chunks[idx].Stage = strings.TrimSpace(op.Stage)
			chunkNote(e, idx, "stage set to "+orNone(e.Chunks[idx].Stage), now, by)
		case "setOwner":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			e.Chunks[idx].Owner = op.Owner
			chunkNote(e, idx, "owner set to "+orNone(op.Owner), now, by)
		case "setChunkWake":
			// trail-only: the wake changes nothing about the chunk until it fires
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			e.Chunks[idx].WakeTs = op.WakeTs
			chunkNote(e, idx, "wake set to "+wakeText(op.WakeTs), now, by)
		case "advance":
			advance(e, note, now, by)
		case "reopen":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			// undo of advance: reopened chunk active, the previously active chunk back to pending
			for i := range e.Chunks {
				if i != idx && e.Chunks[i].Status == "active" {
					e.Chunks[i].Status = "pending"
				}
			}
			e.Chunks[idx].Status = "active"
			chunkNote(e, idx, "reopened"+noteSuffix(note), now, by)
		case "attachWork":
			idx, _ := ResolveChunkIndex(e, op.Chunk)
			ref := waveobj.ChunkWorkRef{Kind: op.Kind, ORef: op.ORef, Ts: now}
			replaced := false
			for i := range e.Chunks[idx].WorkRefs {
				if e.Chunks[idx].WorkRefs[i].ORef == op.ORef {
					e.Chunks[idx].WorkRefs[i] = ref // refresh ts; idempotent
					replaced = true
					break
				}
			}
			if !replaced {
				e.Chunks[idx].WorkRefs = append(e.Chunks[idx].WorkRefs, ref)
			}
			// a chunk with work on it is in progress; detaching later does not undo that
			if e.Chunks[idx].Status == "pending" {
				e.Chunks[idx].Status = "active"
				chunkNote(e, idx, "activated", now, by)
			}
			chunkNote(e, idx, workNote(op.Kind, op.ORef, "attached"), now, by)
		case "detachWork":
			removeRef := func(idx int) bool {
				out := e.Chunks[idx].WorkRefs[:0]
				removed := false
				for _, w := range e.Chunks[idx].WorkRefs {
					if w.ORef == op.ORef {
						removed = true
						continue
					}
					out = append(out, w)
				}
				e.Chunks[idx].WorkRefs = out
				return removed
			}
			if op.Chunk != "" {
				idx, _ := ResolveChunkIndex(e, op.Chunk)
				if removeRef(idx) {
					chunkNote(e, idx, workNote(op.Kind, op.ORef, "detached"), now, by)
				}
			} else {
				for i := range e.Chunks {
					if removeRef(i) {
						chunkNote(e, i, workNote(op.Kind, op.ORef, "detached"), now, by)
					}
				}
			}
		}
	}
	*orig = *e
	return nil
}

const workNoteIDLen = 8

// workNote words an attach or detach trail note as "run 5f2d916b attached". A detach carries no kind,
// so the oref's own prefix stands in for it.
func workNote(kind, oref, verb string) string {
	prefix, id, found := strings.Cut(oref, ":")
	if !found {
		prefix, id = kind, oref
	}
	if kind == "" {
		kind = prefix
	}
	if len(id) > workNoteIDLen {
		id = id[:workNoteIDLen]
	}
	return kind + " " + id + " " + verb
}

// NextChunk is the index of the chunk an initiative picks up next, -1 when none is open: the active one, else the
// first open one, a deferred one only when nothing else is open. nextChunk in frontend/app/view/jarvis/effortmodel.ts
// applies the same rule.
func NextChunk(chunks []waveobj.EffortChunk) int {
	open := func(c waveobj.EffortChunk) bool { return c.Status != chunkStatusDone && c.Status != "skipped" }
	picks := []func(waveobj.EffortChunk) bool{
		func(c waveobj.EffortChunk) bool { return c.Status == chunkStatusActive },
		func(c waveobj.EffortChunk) bool { return open(c) && c.Status != chunkStatusDeferred },
		open,
	}
	for _, pick := range picks {
		for i, c := range chunks {
			if pick(c) {
				return i
			}
		}
	}
	return -1
}

// advance marks the active chunk done and activates the next chunk by NextChunk (the run-card contract: one active
// at a time, so a chunk still active after the one marked done leaves nothing to activate).
func advance(e *waveobj.Effort, note string, now int64, by NoteAuthor) {
	active := -1
	for i, c := range e.Chunks {
		if c.Status == chunkStatusActive {
			active = i
			break
		}
	}
	if active >= 0 {
		e.Chunks[active].Status = chunkStatusDone
		chunkNote(e, active, statusNote(chunkStatusDone, note), now, by)
		effortEvent(e, "chunk-done", e.Chunks[active].Label, note, now)
	}
	next := NextChunk(e.Chunks)
	if next < 0 || e.Chunks[next].Status == chunkStatusActive {
		return
	}
	e.Chunks[next].Status = chunkStatusActive
	chunkNote(e, next, "activated", now, by)
}

// wakeText is a chunk wake as its trail note reads it.
func wakeText(ts int64) string {
	if ts == 0 {
		return "(none)"
	}
	return time.UnixMilli(ts).Format(WakeLayout)
}

func orNone(s string) string {
	if s == "" {
		return "(none)"
	}
	return s
}

func derefAt(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}
