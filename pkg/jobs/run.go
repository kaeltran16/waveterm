// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobs

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/panichandler"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	outputDirName = "jobs"
	// progress is persisted and published at most this often
	progressEvery = 2 * time.Second
	lastLineMax   = 200 // characters
	tailLines     = 20
	tailBytes     = 4096
	// how much of the output's end a tail reads before cutting it to tailLines and tailBytes
	tailReadBytes = 64 * 1024
	// a line with no newline yet is kept to this size: a redrawn progress bar never ends its line
	pendingMax = 16 * 1024
	// the env var a job must not get: the agent hook gates on it, so a claude -p inside a job would report as the
	// starting agent
	blockIdVar = "WAVETERM_BLOCKID"
	// the oid's first characters name a job in its line
	shortIdLen = 8
)

// one per job this wavesrv runs; the lock keeps a kill off a tree whose handle end has closed
type runningJob struct {
	mu     sync.Mutex
	tree   *procTree
	killed string // the End of the first kill, "" for none
	ended  bool
}

// kill ends the tree unless the job already ended, records why as the job's End, and reports whether it did.
func (r *runningJob) kill(end string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.ended {
		return false
	}
	if r.killed == "" {
		r.killed = end
	}
	r.tree.kill()
	return true
}

// end releases the tree of a job whose shell exited, and returns the End of the kill that ended it, "" for none.
func (r *runningJob) end() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.ended = true
	r.tree.close()
	return r.killed
}

var (
	runningMu sync.Mutex
	running   = map[string]*runningJob{}
)

// Start runs job's command under bash in job.Cwd, its stdout and stderr merged into a file in the wave data dir, with
// env set over base (wavesrv's own environment when nil). It fills the job's OID, OutputPath and StartedTs, records
// it, and watches it until it ends. The process is not bound to ctx: a job outlives the call that started it.
func Start(ctx context.Context, job *waveobj.Job, base []string, env map[string]string) error {
	if job.OID == "" {
		job.OID = uuid.NewString()
	}
	dir := filepath.Join(wavebase.GetWaveDataDir(), outputDirName)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("making the jobs output dir: %w", err)
	}
	job.OutputPath = filepath.Join(dir, job.OID+".log")
	out, err := os.Create(job.OutputPath)
	if err != nil {
		return fmt.Errorf("creating the job's output file: %w", err)
	}
	c, err := shellCommand(job.Command)
	if err != nil {
		out.Close()
		return err
	}
	c.Dir = job.Cwd
	if base == nil {
		base = os.Environ()
	}
	c.Env = jobEnv(base, env)
	c.Stdout, c.Stderr = out, out
	tree, err := startTree(c, treeOwner(ctx, job))
	if err != nil {
		out.Close()
		return fmt.Errorf("starting the job: %w", err)
	}
	job.StartedTs = time.Now().UnixMilli()
	// registered before it is recorded, so a stop that lists it always finds it
	r := &runningJob{tree: tree}
	runningMu.Lock()
	running[job.OID] = r
	runningMu.Unlock()
	if err := Insert(ctx, job); err != nil {
		// unrecorded, nothing could show or kill it
		runningMu.Lock()
		delete(running, job.OID)
		runningMu.Unlock()
		tree.kill()
		c.Wait()
		tree.close()
		out.Close()
		return fmt.Errorf("recording the job: %w", err)
	}
	go func() {
		defer func() {
			panichandler.PanicHandler("jobs:watch", recover())
		}()
		watch(job, c, out, r)
	}()
	return nil
}

// treeOwner is the owner an owned job's tree registers under: its worker's block plus the job, so the memory gate
// counts it as the worker's. The zero owner, which stays unregistered, for a plain job or one whose worker block is
// not found: that only leaves the job outside its worker's claim, so it never fails the start.
func treeOwner(ctx context.Context, job *waveobj.Job) jobobject.Owner {
	if !job.Owned {
		return jobobject.Owner{}
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, job.TabId)
	if err != nil || tab == nil || len(tab.BlockIds) == 0 {
		log.Printf("jobs: job %s runs outside its worker's claim: no block found for tab %s (err %v)", job.OID, job.TabId, err)
		return jobobject.Owner{}
	}
	return jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: tab.BlockIds[0], Job: job.OID}
}

// Kill ends a running job's whole process tree; its watcher records it killed from its row.
func Kill(ctx context.Context, oid string) error {
	runningMu.Lock()
	r := running[oid]
	runningMu.Unlock()
	if r == nil {
		if _, err := Get(ctx, oid); err != nil {
			return fmt.Errorf("killing job %s: %w", oid, err)
		}
		return fmt.Errorf("job %s is not running", oid)
	}
	if !r.kill(EndKilled) {
		return fmt.Errorf("job %s has already ended", oid)
	}
	return nil
}

// StopOwned ends the whole tree of each owned job the worker in tabId runs. A stopped job's line is dropped: routing
// it would resume the worker that was stopped.
func StopOwned(ctx context.Context, tabId string) {
	for _, job := range OwnedBy(ctx, tabId) {
		runningMu.Lock()
		r := running[job.OID]
		runningMu.Unlock()
		if r == nil {
			log.Printf("jobs: stopping job %s of tab %s: no process here runs it", job.OID, tabId)
			continue
		}
		r.kill(EndStopped)
	}
}

// jobEnv is base with env set over it, without the starting agent's block id.
func jobEnv(base []string, env map[string]string) []string {
	rtn := make([]string, 0, len(base)+len(env))
	for _, kv := range base {
		name, _, _ := strings.Cut(kv, "=")
		if _, set := env[name]; set || strings.EqualFold(name, blockIdVar) {
			continue
		}
		rtn = append(rtn, kv)
	}
	for k, v := range env {
		rtn = append(rtn, k+"="+v)
	}
	return rtn
}

// watch follows a started job's output until it exits, then records its end and routes its line.
func watch(job *waveobj.Job, c *exec.Cmd, out *os.File, r *runningJob) {
	ctx := context.Background()
	exited := make(chan error, 1)
	go func() { exited <- c.Wait() }()
	reader, err := os.Open(job.OutputPath)
	if err != nil {
		log.Printf("jobs: reading the output of job %s: %v", job.OID, err)
	}
	p := &progress{count: job.Count}
	ticker := time.NewTicker(progressEvery)
	defer ticker.Stop()
	var timeout <-chan time.Time
	if job.TimeoutMs > 0 {
		timer := time.NewTimer(time.Duration(job.TimeoutMs) * time.Millisecond)
		defer timer.Stop()
		timeout = timer.C
	}
	var waitErr error
loop:
	for {
		select {
		case waitErr = <-exited:
			break loop
		case <-timeout:
			r.kill(EndTimeout)
			timeout = nil
		case <-ticker.C:
			if p.readFrom(reader) {
				saveProgress(ctx, job.OID, p)
			}
		}
	}
	killed := r.end()
	runningMu.Lock()
	delete(running, job.OID)
	runningMu.Unlock()
	out.Close()
	p.readFrom(reader)
	p.flush()
	if reader != nil {
		reader.Close()
	}
	end, code := EndExited, exitCode(job.OID, waitErr)
	if killed != "" {
		end = killed
	}
	endedTs := time.Now().UnixMilli()
	ended, err := Update(ctx, job.OID, func(j *waveobj.Job) error {
		j.Done, j.LastLine = p.done, p.last
		j.End, j.ExitCode, j.EndedTs = end, code, endedTs
		j.Line = endLine(j, tail(j.OutputPath))
		// the stored record's Attached decides, so a detach racing this end routes the line exactly once
		switch {
		case end == EndStopped:
			j.LineState = LineDelivered
		case j.Attached:
			j.LineState = LineAwaited
		default:
			j.LineState = LineOwed
		}
		return nil
	})
	if err != nil {
		log.Printf("jobs: recording the end of job %s: %v", job.OID, err)
		return
	}
	if ended.LineState == LineOwed {
		Ended(ctx, ended)
	}
}

func saveProgress(ctx context.Context, oid string, p *progress) {
	_, err := Update(ctx, oid, func(j *waveobj.Job) error {
		j.Done, j.LastLine = p.done, p.last
		return nil
	})
	if err != nil {
		log.Printf("jobs: recording the progress of job %s: %v", oid, err)
	}
}

func exitCode(oid string, err error) int {
	if err == nil {
		return 0
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return exitErr.ExitCode()
	}
	log.Printf("jobs: waiting on job %s: %v", oid, err)
	return -1
}

// progress reads a job's output as it is written: the count of lines holding the count substring, and the newest
// non-blank line.
type progress struct {
	count   string
	done    int
	last    string
	pending []byte // the output after its last newline
}

// readFrom feeds what f holds past what it already read, and reports whether the progress changed.
func (p *progress) readFrom(f *os.File) bool {
	if f == nil {
		return false
	}
	done, last := p.done, p.last
	b, err := io.ReadAll(f)
	if err != nil {
		log.Printf("jobs: reading %s: %v", f.Name(), err)
	}
	p.feed(b)
	return p.done != done || p.last != last
}

func (p *progress) feed(b []byte) {
	p.pending = append(p.pending, b...)
	for {
		i := bytes.IndexByte(p.pending, '\n')
		if i < 0 {
			break
		}
		p.line(string(p.pending[:i]))
		p.pending = p.pending[i+1:]
	}
	if len(p.pending) > pendingMax {
		p.pending = bytes.Clone(p.pending[len(p.pending)-pendingMax:])
	}
	if s := newest(string(p.pending)); s != "" {
		p.last = s
	}
}

// flush takes the output's last line when it ended with no newline.
func (p *progress) flush() {
	if len(p.pending) > 0 {
		p.line(string(p.pending))
		p.pending = nil
	}
}

func (p *progress) line(s string) {
	s = utilfn.StripANSI(s)
	if p.count != "" && strings.Contains(s, p.count) {
		p.done++
	}
	if n := newest(s); n != "" {
		p.last = n
	}
}

// newest is a line's latest redraw: its last non-blank part between carriage returns, without ANSI, capped.
func newest(s string) string {
	for _, part := range slices.Backward(strings.Split(utilfn.StripANSI(s), "\r")) {
		if t := strings.TrimSpace(part); t != "" {
			return capRunes(t, lastLineMax)
		}
	}
	return ""
}

func capRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

// tail is the end of the output file: its last tailLines non-blank lines, each as its latest redraw, at most
// tailBytes. "" when the file cannot be read.
func tail(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	if info, err := f.Stat(); err == nil && info.Size() > tailReadBytes {
		f.Seek(info.Size()-tailReadBytes, io.SeekStart)
	}
	b, err := io.ReadAll(f)
	if err != nil {
		log.Printf("jobs: reading the tail of %s: %v", path, err)
		return ""
	}
	var lines []string
	for l := range strings.SplitSeq(string(b), "\n") {
		if n := newest(l); n != "" {
			lines = append(lines, n)
		}
	}
	lines = lines[max(0, len(lines)-tailLines):]
	s := strings.Join(lines, "\n")
	if len(s) > tailBytes {
		s = s[len(s)-tailBytes:]
		// start on a whole line
		if i := strings.IndexByte(s, '\n'); i >= 0 {
			s = s[i+1:]
		}
	}
	return s
}

// endLine is the line a job owes at its end, followed by its output's tail. A chunk job's names its chunk; the
// conductor's prefix is added where it is delivered.
func endLine(job *waveobj.Job, outTail string) string {
	var what string
	switch job.End {
	case EndKilled:
		what = "killed from its row"
	case EndCutoff:
		what = "cut off by an Arc restart"
	case EndTimeout:
		what = "timed out"
	case EndStopped:
		what = "stopped with its worker"
	default:
		what = fmt.Sprintf("exited %d", job.ExitCode)
	}
	on := ""
	if job.Chunk != "" {
		on = " on " + job.Chunk
	}
	id := job.OID[:min(shortIdLen, len(job.OID))]
	dur := time.Duration(job.EndedTs-job.StartedTs) * time.Millisecond
	line := fmt.Sprintf("job %s%s %s after %s: %s", id, on, what, shortDuration(dur), job.Command)
	if outTail == "" {
		return line
	}
	return line + "\n" + outTail
}

// shortDuration is d as 42s, 3m05s or 1h02m.
func shortDuration(d time.Duration) string {
	d = max(d, 0)
	switch {
	case d < time.Minute:
		return fmt.Sprintf("%ds", int(d/time.Second))
	case d < time.Hour:
		return fmt.Sprintf("%dm%02ds", int(d/time.Minute), int(d%time.Minute/time.Second))
	default:
		return fmt.Sprintf("%dh%02dm", int(d/time.Hour), int(d%time.Hour/time.Minute))
	}
}
