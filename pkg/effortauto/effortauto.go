// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package effortauto decides the autonomous mode's state machine on waveobj.EffortAutonomy: which states allow
// each action, the state it moves to, the line it owes the conductor, and the gate on the conductor's starts. It
// reads and writes nothing; the server applies its answers under effortstore.Update.
package effortauto

import (
	"cmp"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/brainstormcheck"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const (
	Action_Start     = "start"
	Action_Handoff   = "handoff"
	Action_Pause     = "pause"
	Action_Resume    = "resume"
	Action_KeepGoing = "keepgoing"
	Action_Stop      = "stop"
	Action_Continue  = "continue"
	Action_Finish    = "finish"
	Action_Standing  = "standing"
	Action_Ack       = "ack"
	// leave makes the initiative ordinary again from any state; the server drops the record, so Apply never sees it
	Action_Leave = "leave"
	// reopen resumes the session of a conductor whose tab was closed, in any state; the server handles it, as leave
	Action_Reopen = "reopen"

	Landing_Branch = "branch"
	Landing_Main   = "main"

	// every line Arc types into a conductor starts with it, so its skill can tell them from the human's
	LinePrefix = "initiative: "

	defaultHarness = "claude"
	// noteAuthorAgent is waveobj.EffortNote.Author of a note an agent wrote
	noteAuthorAgent = "agent"
	// the check-in is raised when the chunk total reaches this multiple of the baseline
	checkInFactor = 2
	// the check-in's answers, as the conductor's line and the initiative's event say them
	checkInKeepGoing = "keep going"
	checkInStop      = "stop"
	// the check-in cleared by itself, said as its answer would be
	checkInCleared = "cleared"
	// a Continue's line, which what to do next follows
	lineContinue = LinePrefix + "continue"

	// the conductor's status is a card, not a report: these keep it short
	standingMaxPoints = 3
	standingMaxLabel  = 12
	standingMaxText   = 200

	// the report's rows are as short as the status's lines
	reportMaxText    = standingMaxText
	reportMaxUnit    = 8
	reportMaxEntries = 20
	reportMaxRefs    = 6
	guardOk          = "ok"
	guardCaught      = "caught"
)

// the ref grammar of a filed report, which the report view parses: a chunk, a run or a commit
var (
	chunkRefRe  = regexp.MustCompile(`^#([1-9][0-9]*)$`)
	runRefRe    = regexp.MustCompile(`^run:[0-9A-Za-z-]+$`)
	commitRefRe = regexp.MustCompile(`^[0-9a-fA-F]{7,40}$`)
)

// ErrState is an action the initiative's current state does not take.
var ErrState = errors.New("EC-AUTO-STATE")

// allowedFrom is the states each action may start from.
var allowedFrom = map[string][]string{
	Action_Handoff: {waveobj.EffortAuto_Kickoff},
	// from stopped only when a conductor is closed mid-turn before its report; no control offers it
	Action_Pause:     {waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Auto, waveobj.EffortAuto_Usage, waveobj.EffortAuto_Stopped},
	Action_Resume:    {waveobj.EffortAuto_Paused},
	Action_KeepGoing: {waveobj.EffortAuto_CheckIn},
	// not one paused in the kickoff (applyStop)
	Action_Stop:     {waveobj.EffortAuto_Auto, waveobj.EffortAuto_Paused, waveobj.EffortAuto_CheckIn},
	Action_Continue: {waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Review, waveobj.EffortAuto_Done},
	Action_Finish:   {waveobj.EffortAuto_Auto, waveobj.EffortAuto_Stopped},
	// every state with a conductor at work: not the kickoff, which holds no status yet, and not done
	Action_Standing: {waveobj.EffortAuto_Auto, waveobj.EffortAuto_Paused, waveobj.EffortAuto_CheckIn, waveobj.EffortAuto_Usage,
		waveobj.EffortAuto_Stopped, waveobj.EffortAuto_Review},
	Action_Ack: {waveobj.EffortAuto_Done},
}

// Facts is what an action reads beyond the record.
type Facts struct {
	Chunks  int    // the initiative's chunk total
	Landing string // handoff
	Done    string // handoff: the done line
	Next    string // continue: what to do next, "" to carry on from where it stopped
	// CheckInOnly is a stop that only answers the check-in, so a stale one cannot stop an initiative that moved on
	CheckInOnly bool
	// Standing is the status a standing action sets; Apply keeps a trimmed copy stamped with Now
	Standing *waveobj.EffortStanding
	// ReportData is a finish's report, nil from a wsh that files none; Apply keeps a trimmed copy stamped with Now
	ReportData *waveobj.EffortReport
	Now        int64
}

// Line is a line owed to the conductor.
func Line(text string) string { return LinePrefix + text }

// Start is the record of an initiative entering the mode, refused for one already in it.
func Start(a *waveobj.EffortAutonomy, goal, harness string, now int64) (*waveobj.EffortAutonomy, error) {
	if a != nil {
		return nil, fmt.Errorf("%w: the initiative is already autonomous (%s)", ErrState, a.State)
	}
	if harness == "" {
		harness = defaultHarness
	}
	return &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff, Goal: strings.TrimSpace(goal), Harness: harness, StartedTs: now}, nil
}

// Apply moves a by action and returns the line it owes the conductor ("" for none). A refusal leaves a as it was.
func Apply(a *waveobj.EffortAutonomy, action string, f Facts) (string, error) {
	from, ok := allowedFrom[action]
	if !ok {
		return "", fmt.Errorf("EC-AUTO-ACTION: unknown action %q", action)
	}
	if !slices.Contains(from, a.State) {
		return "", fmt.Errorf("%w: cannot %s an initiative that is %s", ErrState, action, a.State)
	}
	switch action {
	case Action_Standing:
		s, err := checkStanding(f.Standing)
		if err != nil {
			return "", err
		}
		s.Ts = f.Now
		a.Standing = s
	case Action_Handoff:
		if err := checkHandoff(f); err != nil {
			return "", err
		}
		a.State, a.Landing, a.Baseline, a.HandoffTs = waveobj.EffortAuto_Auto, f.Landing, f.Chunks, f.Now
		// the line the conductor's kickoff waits on; owed here so a client that fails after the hand off loses none
		return brainstormcheck.LineApproved, nil
	case Action_Pause:
		a.State, a.PausedFrom, a.PausedTs = waveobj.EffortAuto_Paused, a.State, f.Now
	case Action_Resume:
		a.State, a.PausedFrom, a.PausedTs = a.PausedFrom, "", 0
		return Line("resumed"), nil
	case Action_KeepGoing:
		a.State, a.Baseline, a.CheckInTs = waveobj.EffortAuto_Auto, f.Chunks, 0
		return Line("check-in: " + checkInKeepGoing), nil
	case Action_Stop:
		return applyStop(a, f)
	case Action_Continue:
		applyContinue(a, f)
		return continueLine(f.Next), nil
	case Action_Finish:
		if slices.ContainsFunc(a.Pending, isContinueLine) {
			return "", fmt.Errorf("EC-AUTO-CONTINUED: the user continued the initiative, so it is not finished: end your turn, and the `%s` line follows", lineContinue)
		}
		if f.ReportData != nil {
			r, err := checkReport(f.ReportData, f.Chunks)
			if err != nil {
				return "", err
			}
			r.Ts = f.Now
			a.ReportData = r
		}
		a.State, a.GateWait = waveobj.EffortAuto_Done, nil
		if a.Landing == Landing_Branch {
			a.State = waveobj.EffortAuto_Review
		}
	case Action_Ack:
		a.Acked = true
	}
	return "", nil
}

func applyStop(a *waveobj.EffortAutonomy, f Facts) (string, error) {
	if f.CheckInOnly && a.State != waveobj.EffortAuto_CheckIn {
		return "", fmt.Errorf("%w: the check-in was answered; the initiative is %s", ErrState, a.State)
	}
	if a.State == waveobj.EffortAuto_Paused && a.PausedFrom == waveobj.EffortAuto_Kickoff {
		return "", fmt.Errorf("%w: cannot stop an initiative that is paused in its kickoff", ErrState)
	}
	line := Line(checkInStop)
	if a.State == waveobj.EffortAuto_CheckIn {
		line = Line("check-in: " + checkInStop)
	}
	a.State, a.StoppedTs, a.GateWait = waveobj.EffortAuto_Stopped, f.Now, nil
	a.PausedFrom, a.PausedTs, a.UsageResetTs = "", 0, 0
	return line, nil
}

// applyContinue takes an ended initiative up again: it clears what the end wrote and keeps what the kickoff settled. A
// merge left as landed would read the branch made next as merged.
func applyContinue(a *waveobj.EffortAutonomy, f Facts) {
	a.State, a.Baseline = waveobj.EffortAuto_Auto, f.Chunks
	a.StoppedTs, a.CheckInTs, a.GateWait = 0, 0, nil
	a.Report, a.Summary, a.ReportData, a.NoCommits, a.Merge, a.Acked = "", "", nil, false, nil, false
}

func continueLine(next string) string {
	if next = asOneLine(next); next != "" {
		return lineContinue + ": " + next
	}
	return lineContinue
}

func isContinueLine(line string) bool {
	return line == lineContinue || strings.HasPrefix(line, lineContinue+": ")
}

// asOneLine is the user's text as Arc types it, where a line break would send it early.
func asOneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

// checkStanding validates a status that came from a model and returns it trimmed, as a copy.
func checkStanding(in *waveobj.EffortStanding) (*waveobj.EffortStanding, error) {
	if in == nil {
		return nil, standingErr("headline", "is empty")
	}
	headline, err := standingLine("headline", in.Headline, standingMaxText, true)
	if err != nil {
		return nil, err
	}
	if len(in.Points) > standingMaxPoints {
		return nil, standingErr("points", "holds %d, at most %d", len(in.Points), standingMaxPoints)
	}
	out := &waveobj.EffortStanding{Headline: headline}
	for i, p := range in.Points {
		field := fmt.Sprintf("points[%d]", i+1)
		label, err := standingLine(field+" label", p.Label, standingMaxLabel, true)
		if err != nil {
			return nil, err
		}
		text, err := standingLine(field+" text", p.Text, standingMaxText, true)
		if err != nil {
			return nil, err
		}
		out.Points = append(out.Points, waveobj.EffortStandingPoint{Label: label, Text: text})
	}
	if out.Risk, err = standingLine("risk", in.Risk, standingMaxText, false); err != nil {
		return nil, err
	}
	return out, nil
}

// standingLine is one field of a status.
func standingLine(field, s string, max int, required bool) (string, error) {
	out, err := oneLine(s, max, required)
	if err != nil {
		return "", standingErr(field, "%v", err)
	}
	return out, nil
}

// oneLine is a model's text field: a single line of at most max runes, trimmed. The error says only what is wrong,
// for the caller to name the field.
func oneLine(s string, max int, required bool) (string, error) {
	if strings.ContainsAny(s, "\r\n") {
		return "", errors.New("must be one line")
	}
	s = strings.TrimSpace(s)
	if s == "" && required {
		return "", errors.New("is empty")
	}
	if n := utf8.RuneCountInString(s); n > max {
		return "", fmt.Errorf("is %d characters, at most %d", n, max)
	}
	return s, nil
}

func standingErr(field, format string, args ...any) error {
	return fmt.Errorf("EC-AUTO-STANDING: %s %s", field, fmt.Sprintf(format, args...))
}

// checkReport validates a finish's report, which came from a model, against the initiative's chunk total, and
// returns it trimmed, as a copy.
func checkReport(in *waveobj.EffortReport, chunks int) (*waveobj.EffortReport, error) {
	r := in.Clone()
	c := &reportCheck{chunks: chunks}
	if len(r.Done) == 0 {
		c.fail("done", "holds no clause")
	}
	c.list("done", len(r.Done))
	for i := range r.Done {
		d, at := &r.Done[i], entry("done", i)
		c.text(at+" text", &d.Text)
		c.line(at+" reading", &d.Reading, reportMaxText, false)
		c.refs(at, d.Refs)
	}
	c.list("calls", len(r.Calls))
	for i := range r.Calls {
		call, at := &r.Calls[i], entry("calls", i)
		c.text(at+" text", &call.Text)
		c.line(at+" why", &call.Why, reportMaxText, false)
		c.refs(at, call.Refs)
	}
	c.list("guards", len(r.Guards))
	for i := range r.Guards {
		g, at := &r.Guards[i], entry("guards", i)
		c.text(at+" clause", &g.Clause)
		c.text(at+" guard", &g.Guard)
		if g.Status != guardOk && g.Status != guardCaught {
			c.fail(at+" status", "must be %s or %s, not %q", guardOk, guardCaught, g.Status)
		}
		c.refs(at, g.Refs)
	}
	c.list("metrics", len(r.Metrics))
	for i := range r.Metrics {
		m, at := &r.Metrics[i], entry("metrics", i)
		c.text(at+" label", &m.Label)
		c.line(at+" unit", &m.Unit, reportMaxUnit, false)
		c.refs(at, m.Refs)
	}
	if r.Spend != nil {
		c.notNegative("spend usd", r.Spend.USD)
		c.notNegative("spend budget", r.Spend.Budget)
	}
	c.notNegative("jobs", float64(r.Jobs))
	c.list("chunks", len(r.Chunks))
	named := map[int]bool{}
	for i := range r.Chunks {
		ch, at := &r.Chunks[i], entry("chunks", i)
		if ch.N < 1 || ch.N > chunks {
			c.fail(at+" n", "is %d, the initiative has chunks 1 to %d", ch.N, chunks)
		}
		if named[ch.N] {
			c.fail(at+" n", "names chunk %d a second time", ch.N)
		}
		named[ch.N] = true
		c.text(at+" name", &ch.Name)
		c.notNegative(at+" usd", ch.USD)
		c.refs(at, ch.Refs)
	}
	c.list("left", len(r.Left))
	for i := range r.Left {
		n, at := &r.Left[i], entry("left", i)
		c.text(at+" text", &n.Text)
		c.refs(at, n.Refs)
	}
	if c.err != nil {
		return nil, c.err
	}
	return r, nil
}

// entry names a list's i'th element in an error, counted from 1 like a chunk.
func entry(list string, i int) string { return fmt.Sprintf("%s[%d]", list, i+1) }

// reportCheck keeps the first thing wrong with a report, so checkReport reads as the list of its rules.
type reportCheck struct {
	chunks int
	err    error
}

func (c *reportCheck) fail(field, format string, args ...any) {
	if c.err == nil {
		c.err = fmt.Errorf("EC-AUTO-REPORT: %s %s", field, fmt.Sprintf(format, args...))
	}
}

// line trims s in place.
func (c *reportCheck) line(field string, s *string, max int, required bool) {
	out, err := oneLine(*s, max, required)
	if err != nil {
		c.fail(field, "%v", err)
		return
	}
	*s = out
}

func (c *reportCheck) text(field string, s *string) { c.line(field, s, reportMaxText, true) }

func (c *reportCheck) list(field string, n int) {
	if n > reportMaxEntries {
		c.fail(field, "holds %d, at most %d", n, reportMaxEntries)
	}
}

func (c *reportCheck) notNegative(field string, v float64) {
	if v < 0 {
		c.fail(field, "is negative")
	}
}

func (c *reportCheck) refs(at string, refs []string) {
	if len(refs) > reportMaxRefs {
		c.fail(at+" refs", "holds %d, at most %d", len(refs), reportMaxRefs)
	}
	for i := range refs {
		field := entry(at+" refs", i)
		c.text(field, &refs[i])
		if !c.isRef(refs[i]) {
			c.fail(field, "is %q, not #n (1 to %d), run:<id> or a commit sha of 7 to 40 hex digits", refs[i], c.chunks)
		}
	}
}

func (c *reportCheck) isRef(ref string) bool {
	if m := chunkRefRe.FindStringSubmatch(ref); m != nil {
		n, err := strconv.Atoi(m[1])
		return err == nil && n <= c.chunks
	}
	return runRefRe.MatchString(ref) || commitRefRe.MatchString(ref)
}

func checkHandoff(f Facts) error {
	if f.Landing != Landing_Branch && f.Landing != Landing_Main {
		return fmt.Errorf("EC-AUTO-LANDING: landing must be %s or %s, not %q", Landing_Branch, Landing_Main, f.Landing)
	}
	if strings.TrimSpace(f.Done) == "" {
		return fmt.Errorf("EC-AUTO-KICKOFF: the kickoff has no done line")
	}
	if f.Chunks == 0 {
		return fmt.Errorf("EC-AUTO-KICKOFF: the initiative has no chunks; add the chunk plan before handing off")
	}
	return nil
}

// ApplyTo is Apply on e's record that also records, on e, the initiative event the action makes: a pause, a resume,
// a stop, a continue or the check-in's answer. A refusal records nothing.
func ApplyTo(e *waveobj.Effort, action string, f Facts) (string, error) {
	from := e.Autonomy.State
	line, err := Apply(e.Autonomy, action, f)
	if err != nil {
		return "", err
	}
	switch action {
	case Action_Pause:
		jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_AutoPaused, "", "", f.Now)
	case Action_Resume:
		jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_AutoResumed, "", "", f.Now)
	case Action_KeepGoing:
		jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_CheckInAnswered, "", checkInKeepGoing, f.Now)
	case Action_Stop:
		if from == waveobj.EffortAuto_CheckIn {
			jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_CheckInAnswered, "", checkInStop, f.Now)
		} else {
			jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_AutoStopped, "", "", f.Now)
		}
	case Action_Continue:
		jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_AutoContinued, "", asOneLine(f.Next), f.Now)
	}
	return line, nil
}

// checkInHolds reports a plan that grew to twice its baseline and has work left: with no open chunk there is nothing to
// ask about going on with. A parked chunk is open.
func checkInHolds(e *waveobj.Effort) bool {
	return len(e.Chunks) >= checkInFactor*e.Autonomy.Baseline && slices.ContainsFunc(e.Chunks, func(c waveobj.EffortChunk) bool {
		return c.Status != "done" && c.Status != "skipped" && c.Status != "deferred"
	})
}

// NoteChunks raises the check-in on an auto initiative whose plan grew to it (checkInHolds), records it on the
// initiative, and reports whether it did.
func NoteChunks(e *waveobj.Effort, now int64) bool {
	a, total := e.Autonomy, len(e.Chunks)
	if a == nil || a.State != waveobj.EffortAuto_Auto || a.Baseline == 0 || !checkInHolds(e) {
		return false
	}
	a.State, a.CheckInTs = waveobj.EffortAuto_CheckIn, now
	jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_CheckInRaised, "", fmt.Sprintf("%d %d", a.Baseline, total), now)
	return true
}

// ClearCheckIn takes an initiative whose check-in no longer holds back to auto, records it on the initiative, and
// returns the line owed for it, "" when nothing cleared. The baseline stays, so a chunk added past it asks again.
func ClearCheckIn(e *waveobj.Effort, now int64) string {
	a := e.Autonomy
	if a == nil || a.State != waveobj.EffortAuto_CheckIn || checkInHolds(e) {
		return ""
	}
	a.State, a.CheckInTs = waveobj.EffortAuto_Auto, 0
	jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_CheckInAnswered, "", checkInCleared, now)
	return Line("check-in: " + checkInCleared)
}

// Unblocked is the lines owed for each chunk that was blocked before and is not after, each with the answer the user
// gave as the change's note.
func Unblocked(before, after []waveobj.EffortChunk) []string {
	var lines []string
	for _, c := range after {
		if c.Status == "blocked" {
			continue
		}
		i := slices.IndexFunc(before, func(b waveobj.EffortChunk) bool { return b.Label == c.Label })
		if i < 0 || before[i].Status != "blocked" {
			continue
		}
		line := Line("chunk unblocked: " + c.Label)
		if answer := agentmsg.Quotable(userReason(c, len(before[i].Notes))); answer != "" {
			line += fmt.Sprintf(" (the user answered: \"%s\")", answer)
		}
		lines = append(lines, line)
	}
	return lines
}

// userReason is the note the user gave with c's change to its status, among its notes from the index from on. An
// agent's reason is not the user's word.
func userReason(c waveobj.EffortChunk, from int) string {
	for i := len(c.Notes) - 1; i >= from; i-- {
		if reason := jarvis.StatusReason(c.Notes[i].Text, c.Status); reason != "" && c.Notes[i].Author != noteAuthorAgent {
			return reason
		}
	}
	return ""
}

// DueWakes clears each chunk wake whose time has come and returns the lines owed for it; a chunk already done or
// skipped is cleared and owes nothing. Only an auto initiative's wakes fire: in any other state they wait, so a
// wake past due while paused or at the check-in fires once the initiative is back in auto.
func DueWakes(a *waveobj.EffortAutonomy, chunks []waveobj.EffortChunk, now int64) []string {
	if a == nil || a.State != waveobj.EffortAuto_Auto {
		return nil
	}
	var lines []string
	for i := range chunks {
		c := &chunks[i]
		if c.WakeTs == 0 || c.WakeTs > now {
			continue
		}
		c.WakeTs = 0
		if c.Status != "done" && c.Status != "skipped" {
			lines = append(lines, Line("chunk due: "+c.Label))
		}
	}
	return lines
}

// roomNames are the resources the gate refuses on as the conductor's line names them.
var roomNames = map[string]string{memgate.ResourceCPU: "CPU", memgate.ResourceMemory: "memory"}

// DueRoom clears the gate wait of an auto initiative once fits says the gate would admit the start it waits on, and
// returns the line owed for it, "" while it waits on. In any other state it waits on, like a chunk's wake. The
// conductor's own wait owes no line: its retry is the start.
func DueRoom(a *waveobj.EffortAutonomy, fits func(*waveobj.EffortGateWait) bool) string {
	if a == nil || a.State != waveobj.EffortAuto_Auto || a.GateWait == nil || a.GateWait.Own || !fits(a.GateWait) {
		return ""
	}
	resource := a.GateWait.Resource
	a.GateWait = nil
	return Line("room to start: " + cmp.Or(roomNames[resource], resource) + " is free")
}

// GateStart refuses a start by the conductor or its workers outside auto; an ordinary initiative (nil) is not gated.
func GateStart(a *waveobj.EffortAutonomy) error {
	if a == nil || a.State == waveobj.EffortAuto_Auto {
		return nil
	}
	return fmt.Errorf("EC-AUTO-GATE: the initiative is %s; nothing new starts until it is back in auto", a.State)
}

// GateRun is GateStart for a run, which it also shapes: an orchestrator run with Autonomous approvals or a quick
// run, attributed to the initiative and, on the branch landing, built in the initiative's tree.
func GateRun(effortOID string, a *waveobj.EffortAutonomy, data *wshrpc.CommandCreateRunData) error {
	if a == nil {
		return nil
	}
	if err := GateStart(a); err != nil {
		return err
	}
	if data.Mode == jarvis.RunMode_Orchestrator {
		autonomous := true
		data.Autonomous = &autonomous
	}
	if data.EffortOID == "" {
		data.EffortOID = effortOID
	}
	if a.Landing == Landing_Branch && a.Worktree != "" {
		data.Worktree = a.Worktree
	}
	return nil
}

// Kickoff is the record the kickoff hands off.
type Kickoff struct {
	Done, NotDoing, FailedIf, Landing string
}

// KickoffFile is the kickoff record as the markdown file every worker and the judge read.
func KickoffFile(title string, k Kickoff) string {
	section := func(name, body string) string {
		if strings.TrimSpace(body) == "" {
			body = "(none)"
		}
		return "## " + name + "\n\n" + strings.TrimSpace(body) + "\n\n"
	}
	return "# Kickoff: " + title + "\n\n" +
		section("Done when", k.Done) +
		section("Not doing", k.NotDoing) +
		section("Failed if", k.FailedIf) +
		section("Lands on", landingText(k.Landing))
}

func landingText(landing string) string {
	if landing == Landing_Branch {
		return Landing_Branch + ": every chunk lands on the initiative branch; the human reviews and merges it at the end"
	}
	return Landing_Main + ": each run lands on main as it finishes"
}
