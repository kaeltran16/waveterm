// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentask

import (
	"fmt"
	"sort"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
)

// downArrow / enter are the only keystrokes needed to drive Claude Code's native
// AskUserQuestion picker for a single-select question. Verified against Claude Code
// v2.1.181 (2026-06-18): the picker starts highlighted at index 0, ESC[B moves the
// highlight down one option, and CR selects. Number-select is not offered, so we
// navigate with arrows only. CC appends its own "Type something"/"Chat about this"
// entries AFTER the agent's options, so the agent option indices map 1:1.
var downArrow = []byte{0x1b, '[', 'B'}

const enter = byte('\r')

// tab advances to the next question tab in Claude Code's multi-question AskUserQuestion picker. A
// single-select confirms + auto-advances on enter (needs no tab); a multi-select toggles on enter
// (staying on the tab) and needs an explicit tab to move on. Verified live against CC v2.1.205
// (2026-07-09).
const tab = byte('\t')

// KeystrokeDelay separates each keystroke the caller injects into the picker. Claude Code's
// Ink (React) TUI tracks the highlighted option as React state; keys delivered in one PTY
// write are handled in a single tick, so a later key reads the pre-update index (e.g. Enter
// confirms the still-default option, or a second arrow undershoots). A short gap lets React
// flush its state between keys. Verified live against CC v2.1.181 (2026-06-18).
const KeystrokeDelay = 60 * time.Millisecond

// EncodeAnswer returns the keystrokes that drive the native picker to the given answer, one
// keystroke per element so the caller delivers them with KeystrokeDelay between each. Supports one
// question (single- or multi-select) or a multi-question batch (see encodeMultiQuestion). Returns an
// error for shapes it cannot encode; callers then fall back to answering in the terminal.
func EncodeAnswer(questions []baseds.AgentAskQuestion, answers []baseds.AgentAnswerItem) ([][]byte, error) {
	if err := ValidateAnswers(questions, answers, false); err != nil {
		return nil, err
	}
	if len(questions) == 1 {
		return encodeSingleQuestion(questions[0], answers[0]), nil
	}
	return encodeMultiQuestion(questions, answers), nil
}

// ValidateAnswers is the one set of rules an answer must pass before anything claims or types it: EncodeAnswer and
// the prose path enforce it, and the Gatekeeper checks its judge's answer with it before delivery. One answer per
// question; each is picks or text, never both; a single-select takes exactly one pick and a multi-select at least
// one; every pick is in range; text is one printable line. A batch question drawn as a preview picker has no
// free-text row. A prose ask is one question answered with text or one pick, since its answer is typed verbatim.
func ValidateAnswers(questions []baseds.AgentAskQuestion, answers []baseds.AgentAnswerItem, prose bool) error {
	if len(questions) == 0 {
		return fmt.Errorf("no questions to answer")
	}
	if prose && len(questions) != 1 {
		return fmt.Errorf("prose ask expects exactly one question, got %d", len(questions))
	}
	if len(answers) != len(questions) {
		return fmt.Errorf("expected %d answers, got %d", len(questions), len(answers))
	}
	batch := len(questions) > 1
	for i, q := range questions {
		err := validateAnswer(q, answers[i], prose, batch)
		if err != nil && batch {
			return fmt.Errorf("question %d: %w", i, err)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func validateAnswer(q baseds.AgentAskQuestion, a baseds.AgentAnswerItem, prose, batch bool) error {
	if a.Text != "" {
		if len(a.SelectedIndexes) > 0 {
			return fmt.Errorf("answer has both text and selected indexes")
		}
		if batch && previewLayout(q) {
			return fmt.Errorf("question shows previews, so its picker has no free-text row: pick an option")
		}
		return validateFreeText(a.Text)
	}
	sel := a.SelectedIndexes
	if q.MultiSelect && !prose {
		if len(sel) == 0 {
			return fmt.Errorf("multi-select expects at least one selected index")
		}
	} else if len(sel) != 1 {
		return fmt.Errorf("single-select expects exactly one selected index, got %d", len(sel))
	}
	for _, idx := range sel {
		if idx < 0 || idx >= len(q.Options) {
			return fmt.Errorf("selected index %d out of range (%d options)", idx, len(q.Options))
		}
	}
	return nil
}

// encodeSingleQuestion drives a standalone one-question picker: free text types into the "Type
// something" row; single-select confirms + closes on enter; multi-select uses its inline Submit row +
// review. Select output is unchanged from the original.
func encodeSingleQuestion(q baseds.AgentAskQuestion, a baseds.AgentAnswerItem) [][]byte {
	if a.Text != "" {
		if previewLayout(q) {
			return chatThenPromptKeys(len(q.Options), a.Text)
		}
		if q.MultiSelect {
			return multiFreeTextKeys(len(q.Options), a.Text)
		}
		return freeTextKeys(len(q.Options), a.Text)
	}
	if q.MultiSelect {
		return encodeMultiSelect(q, a.SelectedIndexes)
	}
	return singleSelectKeys(a.SelectedIndexes[0])
}

// validateFreeText rejects shapes we can't drive: empty text, or any control character. A literal Tab
// would advance the picker's tab bar, ESC would cancel, and CR/LF would submit — so v1 free text is
// restricted to single-line printable input.
func validateFreeText(text string) error {
	if text == "" {
		return fmt.Errorf("free-text answer is empty")
	}
	for _, r := range text {
		if r < 0x20 || r == 0x7f {
			return fmt.Errorf("free-text answer must be single-line printable text (found control char %q)", r)
		}
	}
	return nil
}

// typeBytes turns a string into one keystroke element per rune so DeliverAnswer spaces each with
// KeystrokeDelay. A multi-byte rune is written atomically (all its bytes in one element) so ConPTY
// can't mis-decode a UTF-8 sequence split across two delayed writes. Verified: printable ASCII lands
// in the CC input intact and in order at 60ms (CC v2.1.206), so no bracketed paste is needed.
func typeBytes(s string) [][]byte {
	out := make([][]byte, 0, len(s))
	for _, r := range s {
		out = append(out, []byte(string(r)))
	}
	return out
}

// freeTextKeys drives CC's "Type something" row for a standalone single-question ask: descend past
// the nOpts options to the input row (index nOpts), type the text inline, then submit with one Enter.
// There is no "open" Enter (Enter on the empty row declines) and no review gate for a single
// question. Verified live against CC v2.1.206 (2026-07-10) with a node-pty harness.
func freeTextKeys(nOpts int, text string) [][]byte {
	keys := make([][]byte, 0, nOpts+len([]rune(text))+1)
	for i := 0; i < nOpts; i++ {
		keys = append(keys, downArrow) // -> "Type something" (index nOpts)
	}
	keys = append(keys, typeBytes(text)...)
	keys = append(keys, []byte{enter}) // type-then-Enter submits directly
	return keys
}

// multiFreeTextKeys types into a multi-select's "Type something" row, where enter only checks the row and moves the
// highlight to the row under the list (Submit alone, Next in a batch), so a second enter is what submits or advances.
// Verified live against CC v2.1.346 (2026-12-14): one enter left the picker open.
func multiFreeTextKeys(nOpts int, text string) [][]byte {
	return append(freeTextKeys(nOpts, text), []byte{enter})
}

// proseTextKeys types a prose answer verbatim into the block terminal: no picker exists
// for a projected prose question, so unlike freeTextKeys there is no arrow prefix — just
// the text and an enter to submit it as the next user message.
func proseTextKeys(text string) [][]byte {
	keys := make([][]byte, 0, len([]rune(text))+1)
	keys = append(keys, typeBytes(text)...)
	return append(keys, []byte{enter})
}

// previewLayout reports whether CC draws q as its side-by-side preview picker, whose rows are the options alone: no
// "Type something" row, and a down from the last option focuses "Chat about this". CC's own test is a single-select
// with any option carrying a preview.
func previewLayout(q baseds.AgentAskQuestion) bool {
	if q.MultiSelect {
		return false
	}
	for _, o := range q.Options {
		if o.Preview != "" {
			return true
		}
	}
	return false
}

// chatThenPromptKeys answers a preview picker in free text: down off the last option onto "Chat about this", enter to
// close the picker, then the text typed as the next prompt, which CC queues while the agent answers the refusal.
// Verified live against CC with a node-pty harness (2026-09-24): the text arrives verbatim as the next user message.
func chatThenPromptKeys(nOpts int, text string) [][]byte {
	keys := make([][]byte, 0, nOpts+len([]rune(text))+2)
	for i := 0; i < nOpts; i++ {
		keys = append(keys, downArrow)
	}
	keys = append(keys, []byte{enter})
	return append(keys, proseTextKeys(text)...)
}

// promptTypedText is the text an answer types as a prompt rather than into a picker: all of a prose answer, and free
// text for a preview question. The transcript shows it as a human prompt, so a dag task's must be noted as typed.
func promptTypedText(questions []baseds.AgentAskQuestion, answers []baseds.AgentAnswerItem) string {
	if len(questions) == 1 && len(answers) == 1 && answers[0].Text != "" && previewLayout(questions[0]) {
		return answers[0].Text
	}
	return ""
}

// singleSelectKeys moves the highlight from option 0 down to idx and presses enter.
func singleSelectKeys(idx int) [][]byte {
	keys := make([][]byte, 0, idx+1)
	for i := 0; i < idx; i++ {
		keys = append(keys, downArrow)
	}
	return append(keys, []byte{enter})
}

// sortedUniqueIndexes returns sel ascending + de-duplicated, so a double-toggle can't cancel a choice.
func sortedUniqueIndexes(sel []int) []int {
	idxs := append([]int(nil), sel...)
	sort.Ints(idxs)
	uniq := make([]int, 0, len(idxs))
	for _, i := range idxs {
		if len(uniq) == 0 || uniq[len(uniq)-1] != i {
			uniq = append(uniq, i)
		}
	}
	return uniq
}

// multiToggleKeys moves to each selected option and toggles it (enter), stopping after the last
// toggle. It returns the final highlight index so a caller can navigate onward. Assumes the tab's
// highlight starts at option 0.
func multiToggleKeys(sel []int) (keys [][]byte, last int) {
	cur := 0
	for _, i := range sortedUniqueIndexes(sel) {
		for d := 0; d < i-cur; d++ {
			keys = append(keys, downArrow)
		}
		keys = append(keys, []byte{enter}) // toggle this option
		cur = i
	}
	return keys, cur
}

// encodeMultiSelect drives a standalone multi-select picker: toggle each option, descend to the
// Submit row (index nOpts+1, after CC's "Type something" row), enter to open the review, enter to
// confirm. Verified live against CC v2.1.199 (2026-07-03).
func encodeMultiSelect(q baseds.AgentAskQuestion, sel []int) [][]byte {
	n := len(q.Options)
	keys, last := multiToggleKeys(sel)
	for d := 0; d < (n+1)-last; d++ {
		keys = append(keys, downArrow)
	}
	return append(keys, []byte{enter}, []byte{enter})
}

// encodeMultiQuestion drives Claude Code's multi-question tab bar (Q1..QN, Submit). Each tab's
// highlight starts at option 0. Single-select: downs + enter, where enter selects AND auto-advances
// to the next tab. Multi-select: toggle each choice, then tab to advance (enter only toggles). After
// the last question the auto-advance (single) or tab (multi) lands on the Submit tab, which shows a
// "Ready to submit your answers?" review defaulting to "Submit answers" -> the final enter confirms
// it. Verified live against CC v2.1.205 (2026-07-09) with a PTY harness driving both trailing types.
//
// A single-select free-text tab types into its "Type something" row, then Enter — which, like a
// single-select, confirms the text AND auto-advances to the next tab (not Tab). Verified live against CC
// v2.1.206 (2026-07-10) for [select][free-text] and [free-text][select] batches. A multi-select's typed
// row takes a second Enter on Next (multiFreeTextKeys).
func encodeMultiQuestion(questions []baseds.AgentAskQuestion, answers []baseds.AgentAnswerItem) [][]byte {
	var keys [][]byte
	for i, q := range questions {
		a := answers[i]
		if a.Text != "" && q.MultiSelect {
			keys = append(keys, multiFreeTextKeys(len(q.Options), a.Text)...)
			continue
		}
		if a.Text != "" {
			keys = append(keys, freeTextKeys(len(q.Options), a.Text)...) // Enter confirms the text AND auto-advances
			continue
		}
		if q.MultiSelect {
			toggles, _ := multiToggleKeys(a.SelectedIndexes)
			keys = append(keys, toggles...)
			keys = append(keys, []byte{tab})
			continue
		}
		keys = append(keys, singleSelectKeys(a.SelectedIndexes[0])...)
	}
	return append(keys, []byte{enter})
}
