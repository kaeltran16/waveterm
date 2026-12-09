// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobobject

import (
	"context"
	"errors"
	"log"
	"sync"
	"time"
)

const (
	OwnerKind_Block  = "block"  // a block shell: agent tab or run worker
	OwnerKind_RunCmd = "runcmd" // an engine plan command
)

type Owner struct {
	Kind string // OwnerKind_*
	Id   string // block id, or the run id that owns the dag
	Cmd  string // run commands: "Setup" | "Verify" | "Check" | "Final"
	Task string // run commands at a task's merge: the task id; else ""
}

type LiveJob struct {
	Owner   Owner
	RootPid int
	Members []int // pids currently in the job
}

// JobUsage is a registered job's use: Current is its committed memory now, CPU the processor time its processes
// have used since it was registered (0 off Windows).
type JobUsage struct {
	Owner   Owner
	RootPid int
	Current uint64
	CPU     time.Duration
}

// JobStats is what a closing job leaves behind: its peak memory in bytes, the total CPU time of its processes
// (user + kernel), and its wall time from registration to close. CPU is 0 when the read failed or off Windows.
type JobStats struct {
	Peak      uint64
	CPU, Wall time.Duration
}

// CloseHook is told the owner, root pid and stats of each registered job that Close closes.
type CloseHook func(o Owner, rootPid int, s JobStats)

var (
	ErrNotMember = errors.New("not a member of the job") // includes: no live job for that owner
	ErrGone      = errors.New("process has already exited")
)

type ownerCtxKey struct{}

func WithOwner(ctx context.Context, o Owner) context.Context {
	return context.WithValue(ctx, ownerCtxKey{}, o)
}

func OwnerFrom(ctx context.Context) (Owner, bool) {
	o, ok := ctx.Value(ownerCtxKey{}).(Owner)
	return o, ok
}

type regEntry struct {
	owner     Owner
	rootPid   int
	since     time.Time       // when Register recorded it: the start of its wall time
	suspended map[int]uintptr // pid -> the process handle Suspend keeps open until Resume or Close
}

// the lock is held across every use of a registered handle, so Close (which unregisters first)
// can never close a handle that LiveJobs or TerminateMember is querying.
var registry = struct {
	mu        sync.Mutex
	jobs      map[uintptr]*regEntry
	closeHook CloseHook
}{jobs: make(map[uintptr]*regEntry)}

// SetCloseHook sets the function Close calls for each registered job it closes; nil clears it.
func SetCloseHook(fn CloseHook) {
	registry.mu.Lock()
	defer registry.mu.Unlock()
	registry.closeHook = fn
}

// Register records job (already attached to the process rootPid) as owned by o.
func Register(job uintptr, rootPid int, o Owner) {
	if job == 0 || !jobsSupported {
		return
	}
	registry.mu.Lock()
	defer registry.mu.Unlock()
	registry.jobs[job] = &regEntry{owner: o, rootPid: rootPid, since: time.Now()}
}

// unregister removes job and returns its entry (nil when it was not registered) and the close hook.
func unregister(job uintptr) (*regEntry, CloseHook) {
	registry.mu.Lock()
	defer registry.mu.Unlock()
	e := registry.jobs[job]
	delete(registry.jobs, job)
	return e, registry.closeHook
}

// LiveJobs queries every registered job's members under the registry lock. nil off Windows.
func LiveJobs() []LiveJob {
	registry.mu.Lock()
	defer registry.mu.Unlock()
	var rtn []LiveJob
	for job, e := range registry.jobs {
		members, err := Members(job)
		if err != nil {
			log.Printf("jobobject: members of job (root pid %d, owner %s %s): %v", e.rootPid, e.owner.Kind, e.owner.Id, err)
			continue
		}
		rtn = append(rtn, LiveJob{Owner: e.owner, RootPid: e.rootPid, Members: members})
	}
	return rtn
}

// anyOwnedJob reports whether match holds for some job registered for o, under the registry lock.
func anyOwnedJob(o Owner, match func(job uintptr) (bool, error)) (bool, error) {
	registry.mu.Lock()
	defer registry.mu.Unlock()
	for job, e := range registry.jobs {
		if e.owner != o {
			continue
		}
		ok, err := match(job)
		if err != nil {
			return false, err
		}
		if ok {
			return true, nil
		}
	}
	return false, nil
}
