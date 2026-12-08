// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentsessions

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/pisession"
)

// indexHome points the home dir at a temp dir with an empty scan cache, and returns its claude projects dir.
func indexHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("USERPROFILE", home)
	t.Setenv("HOME", home)
	projects := filepath.Join(home, ".claude", "projects", "C--repo")
	if err := os.MkdirAll(projects, 0o755); err != nil {
		t.Fatal(err)
	}
	clearScanCache()
	t.Cleanup(func() {
		waitWarmup(t)
		clearScanCache()
	})
	return projects
}

func clearScanCache() {
	scanCacheMu.Lock()
	clear(scanCache)
	scanCacheMu.Unlock()
}

// writeSession writes a claude transcript holding one prompt, last written ago before now.
func writeSession(t *testing.T, dir, id, prompt string, ago time.Duration) string {
	t.Helper()
	path := writeJSONL(t, dir, id+".jsonl", `{"type":"user","cwd":"/repo","message":{"role":"user","content":"`+prompt+`"}}`)
	ts := time.Now().Add(-ago)
	if err := os.Chtimes(path, ts, ts); err != nil {
		t.Fatal(err)
	}
	return path
}

// countReads counts transcript reads, from any goroutine, by path, until the test ends.
func countReads(t *testing.T) func() map[string]int {
	t.Helper()
	var mu sync.Mutex
	reads := map[string]int{}
	orig := readLines
	readLines = func(path string) []string {
		mu.Lock()
		reads[path]++
		mu.Unlock()
		return orig(path)
	}
	t.Cleanup(func() { readLines = orig })
	return func() map[string]int {
		mu.Lock()
		defer mu.Unlock()
		out := reads
		reads = map[string]int{}
		return out
	}
}

func total(reads map[string]int) int {
	n := 0
	for _, c := range reads {
		n += c
	}
	return n
}

func waitWarmup(t *testing.T) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for warming.Load() {
		if time.Now().After(deadline) {
			t.Fatal("warm-up did not finish")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// overCap is one session more than a synchronous call may parse
const overCap = syncParseMax + 1

func writeSessions(t *testing.T, dir string, n int) {
	t.Helper()
	for i := 0; i < n; i++ {
		writeSession(t, dir, fmt.Sprintf("s%03d", i), fmt.Sprintf("prompt %d", i), time.Duration(i)*time.Minute)
	}
}

func TestIndexedNewestFirst(t *testing.T) {
	dir := indexHome(t)
	writeSession(t, dir, "mid", "the middle one", 2*time.Hour)
	writeSession(t, dir, "new", "the newest one", time.Hour)
	writeSession(t, dir, "old", "the oldest one", 3*time.Hour)
	writeSession(t, dir, "gone", "outside the window", 40*24*time.Hour)

	got, complete := Indexed(IndexWindowDays)
	if !complete {
		t.Error("three sessions fit in one synchronous pass")
	}
	var ids []string
	for _, s := range got {
		ids = append(ids, s.Info.ID)
	}
	if fmt.Sprint(ids) != "[new mid old]" {
		t.Fatalf("ids = %v, want [new mid old]", ids)
	}
	if got[0].Info.Runtime != "claude" || got[0].Info.ResumeCommand != "claude --resume new" || got[0].Info.TranscriptPath == "" {
		t.Errorf("info = %+v", got[0].Info)
	}
	if len(got[0].Turns) != 1 || got[0].Turns[0].Text != "the newest one" {
		t.Errorf("turns = %+v", got[0].Turns)
	}
}

func TestIndexedParsesAtMost100Uncached(t *testing.T) {
	dir := indexHome(t)
	writeSessions(t, dir, overCap)
	reads := countReads(t)
	// a warm-up already running keeps Indexed from starting one, so only its own reads are counted
	warming.Store(true)
	got, complete := Indexed(IndexWindowDays)
	warming.Store(false)
	if n := total(reads()); n != syncParseMax {
		t.Errorf("read %d files, want %d", n, syncParseMax)
	}
	if complete {
		t.Error("complete must be false while candidates were skipped")
	}
	if len(got) != syncParseMax || got[0].Info.ID != "s000" {
		t.Errorf("want the newest %d sessions, got %d starting %q", syncParseMax, len(got), got[0].Info.ID)
	}
}

// shrinkByteBudget lets one call read a single transcript before its byte budget is spent.
func shrinkByteBudget(t *testing.T) {
	t.Helper()
	orig := syncParseBytes
	syncParseBytes = 1
	t.Cleanup(func() { syncParseBytes = orig })
}

func TestScanSessionsStopsAtByteBudget(t *testing.T) {
	dir := indexHome(t)
	writeSessions(t, dir, 5)
	shrinkByteBudget(t)
	reads := countReads(t)
	warming.Store(true)
	got, complete := ScanSessions(IndexWindowDays, 10)
	warming.Store(false)
	if n := total(reads()); n != 1 {
		t.Errorf("read %d files, want 1", n)
	}
	if complete {
		t.Error("complete must be false while candidates were skipped")
	}
	if len(got) != 1 || got[0].ID != "s000" {
		t.Errorf("want only the newest session, got %+v", got)
	}
}

func TestScanSessionsKeepsStaleEntryPastBudget(t *testing.T) {
	dir := indexHome(t)
	writeSession(t, dir, "new", "the newest one", time.Hour)
	older := writeSession(t, dir, "old", "the older one", 2*time.Hour)
	if _, complete := ScanSessions(IndexWindowDays, 10); !complete {
		t.Fatal("two sessions fit in one synchronous pass")
	}
	f, err := os.OpenFile(older, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.WriteString("\n" + `{"type":"assistant","message":{"content":[{"type":"text","text":"more"}]}}`)
	f.Close()
	if err != nil {
		t.Fatal(err)
	}
	// newer than the grown one, so the single read the budget allows goes to it
	newer := filepath.Join(dir, "new.jsonl")
	ts := time.Now().Add(time.Minute)
	if err := os.Chtimes(newer, ts, ts); err != nil {
		t.Fatal(err)
	}
	shrinkByteBudget(t)
	warming.Store(true)
	got, complete := ScanSessions(IndexWindowDays, 10)
	warming.Store(false)
	if complete {
		t.Error("complete must be false while the grown transcript was not re-read")
	}
	if len(got) != 2 || got[1].ID != "old" || got[1].Task != "the older one" {
		t.Errorf("the grown transcript must stay listed from its stale entry, got %+v", got)
	}
}

func TestIndexedSecondPassReadsNothing(t *testing.T) {
	dir := indexHome(t)
	writeSessions(t, dir, overCap)
	reads := countReads(t)
	if _, complete := Indexed(IndexWindowDays); complete {
		t.Fatal("the first pass leaves one candidate to the warm-up")
	}
	waitWarmup(t)
	if r := reads(); total(r) != overCap || len(r) != overCap {
		t.Fatalf("pass and warm-up read %d files (%d distinct), want each of %d once", total(r), len(r), overCap)
	}
	got, complete := Indexed(IndexWindowDays)
	if n := total(reads()); n != 0 {
		t.Errorf("a warm second pass read %d files, want 0", n)
	}
	if !complete || len(got) != overCap {
		t.Errorf("complete = %v, sessions = %d", complete, len(got))
	}
}

func TestIndexedRereadsGrownTranscript(t *testing.T) {
	dir := indexHome(t)
	path := writeSession(t, dir, "live", "start the work", time.Hour)
	q := ParseQuery("zebraword")
	got, _ := Indexed(IndexWindowDays)
	if ok, _, _, _ := q.Match(got[0], 20); ok {
		t.Fatal("the word is not written yet")
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.WriteString("\n" + `{"type":"assistant","message":{"content":[{"type":"text","text":"found the zebraword"}]}}`)
	f.Close()
	if err != nil {
		t.Fatal(err)
	}
	got, _ = Indexed(IndexWindowDays)
	if ok, hits, _, _ := q.Match(got[0], 20); !ok || len(hits) != 1 || hits[0].Speaker != "agent" {
		t.Fatalf("a grown transcript must be re-read: ok = %v, hits = %+v", ok, hits)
	}
}

func TestIndexedPrunesDeletedTranscripts(t *testing.T) {
	dir := indexHome(t)
	keep := writeSession(t, dir, "keep", "kept", time.Hour)
	gone := writeSession(t, dir, "gone", "deleted", 2*time.Hour)
	if got, _ := Indexed(IndexWindowDays); len(got) != 2 {
		t.Fatalf("got %d sessions, want 2", len(got))
	}
	if err := os.Remove(gone); err != nil {
		t.Fatal(err)
	}
	got, _ := Indexed(IndexWindowDays)
	if len(got) != 1 || got[0].Info.ID != "keep" {
		t.Fatalf("got %+v, want only keep", got)
	}
	scanCacheMu.Lock()
	_, hasGone := scanCache[gone]
	_, hasKeep := scanCache[keep]
	scanCacheMu.Unlock()
	if hasGone || !hasKeep {
		t.Errorf("cache holds gone = %v, keep = %v; want only keep", hasGone, hasKeep)
	}
}

func TestStartWarmupIsIdempotent(t *testing.T) {
	dir := indexHome(t)
	writeSessions(t, dir, 5)
	reads := countReads(t)
	counted := readLines
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	readLines = func(path string) []string {
		once.Do(func() { close(entered) })
		<-release
		return counted(path)
	}
	StartWarmup()
	<-entered
	StartWarmup()
	close(release)
	waitWarmup(t)
	r := reads()
	if len(r) != 5 {
		t.Fatalf("warm-up read %d distinct files, want 5", len(r))
	}
	for path, n := range r {
		if n != 1 {
			t.Errorf("%s read %d times, want once", filepath.Base(path), n)
		}
	}
}

func TestPinnedSessionsFindsOldClaudeSession(t *testing.T) {
	dir := indexHome(t)
	path := writeSession(t, dir, "old", "pinned long ago", 40*24*time.Hour)

	got := PinnedSessions([]string{"claude:old"}, map[string]bool{})
	if len(got) != 1 {
		t.Fatalf("want the pinned session past the window, got %d", len(got))
	}
	s := got[0]
	if s.ID != "old" || s.Runtime != "claude" || s.TranscriptPath != path || s.ResumeCommand != "claude --resume old" {
		t.Fatalf("info = %+v", s)
	}
	if age := time.Since(time.UnixMilli(s.LastActiveTs)); age < 39*24*time.Hour {
		t.Fatalf("lastActiveTs is the transcript's mtime, got an age of %v", age)
	}
}

func TestPinnedSessionsFindsPiSession(t *testing.T) {
	indexHome(t)
	root := SessionRoot("pi")
	buildPiTree(t, root)
	if err := os.Rename(filepath.Join(root, "C_Users_Bob_not_the_repo", "session-uuid.jsonl"),
		filepath.Join(root, "C_Users_Bob_not_the_repo", "2026-08-11T03-00-00-000Z_session-uuid.jsonl")); err != nil {
		t.Fatal(err)
	}
	got := PinnedSessions([]string{"pi:session-uuid"}, nil)
	if len(got) != 1 || got[0].ID != "session-uuid" || got[0].Runtime != "pi" {
		t.Fatalf("want the pinned pi session, got %+v", got)
	}
}

func TestPinnedSessionsSkipsMissingTranscript(t *testing.T) {
	dir := indexHome(t)
	path := writeSession(t, dir, "deleted", "pinned then deleted", 40*24*time.Hour)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	got := PinnedSessions([]string{"claude:deleted", "codex:abc", "run:abc", "nocolon", "claude:"}, nil)
	if len(got) != 0 {
		t.Fatalf("a missing transcript, an unsupported runtime and a run key give nothing, got %+v", got)
	}
}

func TestPinnedSessionsSkipsHave(t *testing.T) {
	dir := indexHome(t)
	writeSession(t, dir, "listed", "already in the window", time.Hour)
	reads := countReads(t)
	got := PinnedSessions([]string{"claude:listed"}, map[string]bool{"claude:listed": true})
	if len(got) != 0 {
		t.Fatalf("a key the caller has is not returned twice, got %+v", got)
	}
	if n := total(reads()); n != 0 {
		t.Fatalf("a key the caller has is not read, got %d reads", n)
	}
}

// a pinned session past the window is read once: the window's prune must not drop what PinnedSessions cached
func TestPinnedSessionPastTheWindowStaysCached(t *testing.T) {
	dir := indexHome(t)
	path := writeSession(t, dir, "old", "pinned long ago", 40*24*time.Hour)
	reads := countReads(t)
	for i := 0; i < 3; i++ {
		Indexed(IndexWindowDays)
		if got := PinnedSessions([]string{"claude:old"}, map[string]bool{}); len(got) != 1 {
			t.Fatalf("want the pinned session, got %d", len(got))
		}
	}
	if n := reads()[path]; n != 1 {
		t.Fatalf("the pinned transcript was read %d times in 3 list calls, want 1", n)
	}
}

// a read that fails once (an antivirus or backup lock) must not cache a finished transcript as "not a
// session": its mtime and size never change again, so the session would stay hidden until restart
func TestIndexedRetriesATranscriptWhoseReadFailed(t *testing.T) {
	dir := indexHome(t)
	writeSession(t, dir, "locked", "read me later", time.Hour)
	orig := readLines
	failed := false
	readLines = func(path string) []string {
		if !failed {
			failed = true
			return nil
		}
		return orig(path)
	}
	t.Cleanup(func() { readLines = orig })
	Indexed(IndexWindowDays)
	if got, _ := Indexed(IndexWindowDays); len(got) != 1 || got[0].Info.ID != "locked" {
		t.Fatalf("want the session once the read succeeds, got %+v", got)
	}
}

// r4-backend F3: the pi provider reads its file a second time, and a failure of that read must not cache the
// finished transcript as "not a session" either
func TestPiSessionWhoseOwnReadFailedIsNotCached(t *testing.T) {
	path := writeTranscript(t, []string{
		`{"type":"session","version":3,"id":"s1","timestamp":"2026-09-17T06:00:00Z","cwd":"C:\repo"}`,
		`{"type":"message","id":"u1","parentId":null,"timestamp":"2026-09-17T06:00:01Z","message":{"role":"user","content":"review the diff"}}`,
	})
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	orig := readPiSession
	readPiSession = func(p string) (*pisession.File, error) {
		return nil, &fs.PathError{Op: "open", Path: p, Err: fs.ErrPermission}
	}
	t.Cleanup(func() { readPiSession = orig })
	c := candidate{path: path, stem: "session", mtime: info.ModTime(), size: info.Size(), p: piProvider("")}
	parseCandidate(c)
	if _, ok := cachedEntry(c); ok {
		t.Fatal("a pi transcript whose read failed was cached")
	}
	readPiSession = orig
	if e := parseCandidate(c); e.info == nil {
		t.Fatal("want the session once the read succeeds")
	}
}

// opencodeCandidate is ses_abc's info file in a fresh opencode tree, as a scan candidate.
func opencodeCandidate(t *testing.T) (candidate, string) {
	t.Helper()
	clearScanCache()
	storage := buildOpencodeTree(t, t.TempDir())
	path := filepath.Join(storage, "session", "proj1", "ses_abc.json")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return candidate{path: path, stem: "ses_abc", mtime: info.ModTime(), size: info.Size(), p: opencodeProvider("")}, storage
}

func TestOpencodeSessionWhoseMessageReadFailedIsNotCached(t *testing.T) {
	c, _ := opencodeCandidate(t)
	orig := readOpencodeFile
	readOpencodeFile = func(p string) ([]byte, error) {
		return nil, &fs.PathError{Op: "open", Path: p, Err: fs.ErrPermission}
	}
	t.Cleanup(func() { readOpencodeFile = orig })
	parseCandidate(c)
	if _, ok := cachedEntry(c); ok {
		t.Fatal("an opencode session whose message files could not be read was cached")
	}
	readOpencodeFile = orig
	if e := parseCandidate(c); e.info == nil {
		t.Fatal("want the session once the read succeeds")
	}
}

func TestOpencodeSessionWhoseMessageDirReadFailedIsNotCached(t *testing.T) {
	c, _ := opencodeCandidate(t)
	orig := readOpencodeDir
	readOpencodeDir = func(p string) ([]os.DirEntry, error) {
		return nil, &fs.PathError{Op: "open", Path: p, Err: fs.ErrPermission}
	}
	t.Cleanup(func() { readOpencodeDir = orig })
	parseCandidate(c)
	if _, ok := cachedEntry(c); ok {
		t.Fatal("an opencode session whose message dir could not be read was cached")
	}
}

func TestOpencodeSessionWithNoMessageDirIsCached(t *testing.T) {
	c, storage := opencodeCandidate(t)
	if err := os.RemoveAll(filepath.Join(storage, "message", "ses_abc")); err != nil {
		t.Fatal(err)
	}
	if e := parseCandidate(c); e.info != nil {
		t.Fatal("a session with no messages has no task, want no session")
	}
	if _, ok := cachedEntry(c); !ok {
		t.Fatal("a missing message dir is an empty session, want it cached")
	}
}

func TestOpencodeSessionWhosePartReadFailedIsNotCached(t *testing.T) {
	c, storage := opencodeCandidate(t)
	parts := filepath.Join(storage, "part")
	orig := readOpencodeFile
	readOpencodeFile = func(p string) ([]byte, error) {
		if strings.HasPrefix(p, parts) {
			return nil, &fs.PathError{Op: "open", Path: p, Err: fs.ErrPermission}
		}
		return orig(p)
	}
	t.Cleanup(func() { readOpencodeFile = orig })
	parseCandidate(c)
	if _, ok := cachedEntry(c); ok {
		t.Fatal("an opencode session whose part files could not be read was cached")
	}
}
