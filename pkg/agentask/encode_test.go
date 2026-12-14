// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentask

import (
	"bytes"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/baseds"
)

func singleSelect(nOpts int) []baseds.AgentAskQuestion {
	opts := make([]baseds.AgentAskOption, nOpts)
	for i := range opts {
		opts[i] = baseds.AgentAskOption{Label: "opt"}
	}
	return []baseds.AgentAskQuestion{{Question: "q", Options: opts}}
}

func ans(idx int) []baseds.AgentAnswerItem {
	return []baseds.AgentAnswerItem{{SelectedIndexes: []int{idx}}}
}

func keysEqual(a, b [][]byte) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !bytes.Equal(a[i], b[i]) {
			return false
		}
	}
	return true
}

func TestEncodeIndex0IsJustEnter(t *testing.T) {
	got, err := EncodeAnswer(singleSelect(3), ans(0))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := [][]byte{{'\r'}}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestEncodeIndex2IsTwoDownThenEnter(t *testing.T) {
	got, err := EncodeAnswer(singleSelect(3), ans(2))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := [][]byte{{0x1b, '[', 'B'}, {0x1b, '[', 'B'}, {'\r'}}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func multiSelectQ(nOpts int) []baseds.AgentAskQuestion {
	qs := singleSelect(nOpts)
	qs[0].MultiSelect = true
	return qs
}

func multiAns(idxs ...int) []baseds.AgentAnswerItem {
	return []baseds.AgentAnswerItem{{SelectedIndexes: idxs}}
}

// Verified live against CC v2.1.199: Enter toggles the highlighted checkbox; ESC[B navigates; the
// "Submit" row sits at index N+1 (after N options + a "Type something" row); Enter on Submit opens a
// review whose default confirms with one more Enter. Target Alpha(0)+Charlie(2) of 4 options.
func TestEncodeMultiSelectTogglesNavigatesAndConfirms(t *testing.T) {
	got, err := EncodeAnswer(multiSelectQ(4), multiAns(0, 2))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{
		{'\r'},             // toggle Alpha (idx0, already highlighted)
		down, down, {'\r'}, // -> Charlie (idx2), toggle
		down, down, down, {'\r'}, // -> Submit (idx N+1=5), open review
		{'\r'}, // confirm "Submit answers"
	}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestEncodeMultiSelectSingleOption(t *testing.T) {
	got, err := EncodeAnswer(multiSelectQ(3), multiAns(1))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{
		down, {'\r'}, // -> Bravo (idx1), toggle
		down, down, down, {'\r'}, // -> Submit (idx N+1=4), open review
		{'\r'}, // confirm
	}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestEncodeMultiSelectDedupesAndSorts(t *testing.T) {
	a, err := EncodeAnswer(multiSelectQ(4), multiAns(2, 0, 2))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	b, _ := EncodeAnswer(multiSelectQ(4), multiAns(0, 2))
	if !keysEqual(a, b) {
		t.Fatalf("out-of-order/duplicate selection should equal sorted-unique: %v vs %v", a, b)
	}
}

func TestEncodeMultiSelectRejectsEmpty(t *testing.T) {
	if _, err := EncodeAnswer(multiSelectQ(3), multiAns()); err == nil {
		t.Fatalf("expected error for empty multi-select selection, got nil")
	}
}

func TestEncodeMultiSelectRejectsOutOfRange(t *testing.T) {
	if _, err := EncodeAnswer(multiSelectQ(3), multiAns(5)); err == nil {
		t.Fatalf("expected error for out-of-range multi-select index, got nil")
	}
}

func TestEncodeRejectsIndexOutOfRange(t *testing.T) {
	if _, err := EncodeAnswer(singleSelect(2), ans(5)); err == nil {
		t.Fatalf("expected error for out-of-range index, got nil")
	}
}

func TestEncodeRejectsZeroSelections(t *testing.T) {
	answers := []baseds.AgentAnswerItem{{SelectedIndexes: []int{}}}
	if _, err := EncodeAnswer(singleSelect(2), answers); err == nil {
		t.Fatalf("expected error for empty selection, got nil")
	}
}

func qn(nOpts int, multi bool) baseds.AgentAskQuestion {
	opts := make([]baseds.AgentAskOption, nOpts)
	for i := range opts {
		opts[i] = baseds.AgentAskOption{Label: "opt"}
	}
	return baseds.AgentAskQuestion{Question: "q", Options: opts, MultiSelect: multi}
}

func item(idxs ...int) baseds.AgentAnswerItem {
	return baseds.AgentAnswerItem{SelectedIndexes: idxs}
}

// Confirmed protocol: single-select = downs + enter (enter auto-advances); multi-select = toggle
// each choice then Tab; the run ends on the Submit tab -> one final enter, no review.
func TestEncodeMultiQuestionTwoSingleSelects(t *testing.T) {
	got, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, false), qn(2, false)},
		[]baseds.AgentAnswerItem{item(1), item(0)},
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{down, {'\r'}, {'\r'}, {'\r'}} // Q1: down,enter(advance) | Q2: enter(advance) | submit
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestEncodeMultiQuestionSingleThenMulti(t *testing.T) {
	got, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, false), qn(3, true)},
		[]baseds.AgentAnswerItem{item(0), item(0, 2)},
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	tabk := []byte{'\t'}
	// Q1 single idx0: enter(advance) | Q2 multi {0,2}: toggle0, down,down, toggle2, Tab | submit
	want := [][]byte{{'\r'}, {'\r'}, down, down, {'\r'}, tabk, {'\r'}}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestEncodeMultiQuestionMultiThenSingle(t *testing.T) {
	got, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(3, true), qn(2, false)},
		[]baseds.AgentAnswerItem{item(1), item(0)},
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	tabk := []byte{'\t'}
	// Q1 multi {1}: down, toggle, Tab | Q2 single idx0: enter(advance) | submit
	want := [][]byte{down, {'\r'}, tabk, {'\r'}, {'\r'}}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestEncodeMultiQuestionThreeSingleSelects(t *testing.T) {
	got, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, false), qn(2, false), qn(2, false)},
		[]baseds.AgentAnswerItem{item(0), item(1), item(0)},
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	// no Tab anywhere; N+1 = 4 enters total
	want := [][]byte{{'\r'}, down, {'\r'}, {'\r'}, {'\r'}}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestEncodeMultiQuestionRejectsAnswerCountMismatch(t *testing.T) {
	_, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, false), qn(2, false)},
		[]baseds.AgentAnswerItem{item(0)},
	)
	if err == nil {
		t.Fatalf("expected error for answer/question count mismatch, got nil")
	}
}

func TestEncodeMultiQuestionRejectsOutOfRange(t *testing.T) {
	_, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, false), qn(2, false)},
		[]baseds.AgentAnswerItem{item(0), item(5)},
	)
	if err == nil {
		t.Fatalf("expected error for out-of-range index in question 2, got nil")
	}
}

func TestEncodeMultiQuestionRejectsEmptyMultiSelect(t *testing.T) {
	_, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, false), qn(3, true)},
		[]baseds.AgentAnswerItem{item(0), item()},
	)
	if err == nil {
		t.Fatalf("expected error for empty multi-select selection in a batch, got nil")
	}
}

func freeAns(text string) []baseds.AgentAnswerItem {
	return []baseds.AgentAnswerItem{{Text: text}}
}

// Free-text single-question (CC v2.1.206): descend past the N options to "Type something" (index N),
// type the string (one element per rune), submit with one Enter. No open-Enter, no review gate.
func TestEncodeFreeTextSingleQuestion(t *testing.T) {
	got, err := EncodeAnswer(singleSelect(2), freeAns("hi"))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{
		down, down, // -> "Type something" (index len(options)=2)
		{'h'}, {'i'}, // type the text
		{'\r'}, // submit directly
	}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestEncodeFreeTextRejectsBothTextAndIndexes(t *testing.T) {
	ans := []baseds.AgentAnswerItem{{Text: "x", SelectedIndexes: []int{0}}}
	if _, err := EncodeAnswer(singleSelect(2), ans); err == nil {
		t.Fatalf("expected error when both text and selectedindexes are set, got nil")
	}
}

// Control characters would corrupt the picker (Tab advances a tab, ESC cancels, CR/LF submit), so
// validateFreeText rejects them for the single-line v1.
func TestEncodeFreeTextRejectsControlChars(t *testing.T) {
	for _, bad := range []string{"a\nb", "a\rb", "a\tb", "a\x1bb", ""} {
		if _, err := EncodeAnswer(singleSelect(2), freeAns(bad)); err == nil {
			t.Fatalf("expected error for control/empty text %q, got nil", bad)
		}
	}
}

// [select][free-text] (CC v2.1.206): Q1 single-select idx0 (Enter auto-advances); Q2 free text
// (down to "Type something", type, Enter confirms + advances to Submit); final Enter confirms.
func TestEncodeMultiQuestionSelectThenFreeText(t *testing.T) {
	got, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, false), qn(2, false)},
		[]baseds.AgentAnswerItem{item(0), {Text: "hi"}},
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{
		{'\r'},     // Q1 idx0: enter (auto-advance)
		down, down, // Q2: -> "Type something" (idx 2)
		{'h'}, {'i'}, // type
		{'\r'}, // confirm free-text + advance to Submit
		{'\r'}, // Submit confirm
	}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

// [free-text][select] (CC v2.1.206): Q1 free text advances on Enter to Q2; Q2 single-select idx1
// (down + enter) advances to Submit; final Enter confirms.
func TestEncodeMultiQuestionFreeTextThenSelect(t *testing.T) {
	got, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, false), qn(2, false)},
		[]baseds.AgentAnswerItem{{Text: "hi"}, item(1)},
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{
		down, down, // Q1: -> "Type something" (idx 2)
		{'h'}, {'i'}, // type
		{'\r'},       // confirm + advance to Q2
		down, {'\r'}, // Q2 idx1: down + enter (select + advance to Submit)
		{'\r'}, // Submit confirm
	}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestProseTextKeysTypesVerbatimNoArrows(t *testing.T) {
	keys := proseTextKeys("B")
	if len(keys) != 2 || string(keys[0]) != "B" || keys[1][0] != enter {
		t.Fatalf("want [B enter], got %q", keys)
	}
}

func withPreview(qs []baseds.AgentAskQuestion) []baseds.AgentAskQuestion {
	qs[0].Options[0].Preview = "shown beside the list"
	return qs
}

// a question whose options carry a preview renders CC's side-by-side picker, which has no "Type something" row: the
// downs step off the last option onto "Chat about this". Free text takes that exit and follows as the next prompt,
// since typing into the picker is ignored and its enter would read as the worker's question being refused (run
// ad78cbcb, t-7 and t-8). Verified live against CC v2.1.278 and later with a PTY harness.
func TestEncodeFreeTextToPreviewQuestionChatsThenTypesAPrompt(t *testing.T) {
	got, err := EncodeAnswer(withPreview(singleSelect(2)), freeAns("hi"))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{
		down, down, // off the last option onto "Chat about this"
		{'\r'},       // close the picker
		{'h'}, {'i'}, // the answer, as a prompt
		{'\r'},
	}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

// a multi-select question never takes the preview layout, so its free text keeps the "Type something" row. Enter on that
// row only checks it and moves to Submit, so a second Enter submits (CC v2.1.346: one Enter left the picker open).
func TestEncodeFreeTextToMultiSelectWithPreviewKeepsTheTextRow(t *testing.T) {
	qs := withPreview(singleSelect(2))
	qs[0].MultiSelect = true
	got, err := EncodeAnswer(qs, freeAns("hi"))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{down, down, {'h'}, {'i'}, {'\r'}, {'\r'}}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

// [multi free-text][select] (CC v2.1.346): in a multi-select tab Enter on the typed row only checks it and moves to Next,
// and a second Enter advances; one Enter left Q2's keys typing into Q1's row
func TestEncodeMultiQuestionMultiSelectFreeTextThenSelect(t *testing.T) {
	got, err := EncodeAnswer(
		[]baseds.AgentAskQuestion{qn(2, true), qn(2, false)},
		[]baseds.AgentAnswerItem{{Text: "hi"}, item(1)},
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	down := []byte{0x1b, '[', 'B'}
	want := [][]byte{
		down, down, // Q1: -> "Type something" (idx 2)
		{'h'}, {'i'},
		{'\r'},       // check the typed row, cursor to Next
		{'\r'},       // Next: advance to Q2
		down, {'\r'}, // Q2 idx1
		{'\r'}, // Submit confirm
	}
	if !keysEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

// in a batch the chat exit would abandon the other questions, so free text for a preview question is refused before a
// key is sent
func TestEncodeMultiQuestionRefusesFreeTextToPreviewQuestion(t *testing.T) {
	qs := []baseds.AgentAskQuestion{qn(2, false), qn(2, false)}
	qs[1].Options[0].Preview = "shown beside the list"
	if _, err := EncodeAnswer(qs, []baseds.AgentAnswerItem{item(0), {Text: "hi"}}); err == nil {
		t.Fatal("want an error for free text to a preview question in a batch")
	}
}

// ValidateAnswers is the one rule set both delivery and the Gatekeeper check an answer against.
func TestValidateAnswers(t *testing.T) {
	preview := qn(2, false)
	preview.Options[0].Preview = "shown beside the list"
	single, multi := qn(3, false), qn(3, true)
	cases := []struct {
		name      string
		questions []baseds.AgentAskQuestion
		answers   []baseds.AgentAnswerItem
		prose     bool
		ok        bool
	}{
		{"single pick", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{item(2)}, false, true},
		{"several picks on multi-select", []baseds.AgentAskQuestion{multi}, []baseds.AgentAnswerItem{item(0, 2)}, false, true},
		{"duplicate picks on multi-select", []baseds.AgentAskQuestion{multi}, []baseds.AgentAnswerItem{item(1, 1)}, false, true},
		{"free text", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{{Text: "something else"}}, false, true},
		{"two questions", []baseds.AgentAskQuestion{single, multi}, []baseds.AgentAnswerItem{item(0), item(1, 2)}, false, true},
		{"free text to a lone preview question", []baseds.AgentAskQuestion{preview}, []baseds.AgentAnswerItem{{Text: "hi"}}, false, true},
		{"prose text", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{{Text: "go"}}, true, true},
		{"prose single pick", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{item(1)}, true, true},

		{"no questions", nil, nil, false, false},
		{"too few answers", []baseds.AgentAskQuestion{single, multi}, []baseds.AgentAnswerItem{item(0)}, false, false},
		{"too many answers", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{item(0), item(1)}, false, false},
		{"picks and text", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{{SelectedIndexes: []int{0}, Text: "x"}}, false, false},
		{"neither picks nor text", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{{}}, false, false},
		{"several picks on single-select", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{item(0, 1)}, false, false},
		{"no picks on multi-select", []baseds.AgentAskQuestion{multi}, []baseds.AgentAnswerItem{item()}, false, false},
		{"index past the end", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{item(3)}, false, false},
		{"negative index", []baseds.AgentAskQuestion{multi}, []baseds.AgentAnswerItem{item(0, -1)}, false, false},
		{"out of range in a batch", []baseds.AgentAskQuestion{single, multi}, []baseds.AgentAnswerItem{item(0), item(1, 3)}, false, false},
		{"multi-line text", []baseds.AgentAskQuestion{single}, []baseds.AgentAnswerItem{{Text: "a\nb"}}, false, false},
		{"free text to a preview question in a batch", []baseds.AgentAskQuestion{single, preview}, []baseds.AgentAnswerItem{item(0), {Text: "hi"}}, false, false},
		{"prose with two questions", []baseds.AgentAskQuestion{single, single}, []baseds.AgentAnswerItem{item(0), item(0)}, true, false},
		{"prose with several picks", []baseds.AgentAskQuestion{multi}, []baseds.AgentAnswerItem{item(0, 1)}, true, false},
	}
	for _, tc := range cases {
		err := ValidateAnswers(tc.questions, tc.answers, tc.prose)
		if (err == nil) != tc.ok {
			t.Errorf("%s: ValidateAnswers err = %v, want ok=%v", tc.name, err, tc.ok)
		}
	}
}
