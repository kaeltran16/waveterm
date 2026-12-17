//go:build windows

// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobobject

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

const (
	helperEnv      = "JOBOBJECT_TEST_HELPER"
	helperLifetime = 60 * time.Second
	exitTimeout    = 10 * time.Second
	allocBytes     = 256 << 20
	briefSpinCPU   = 300 * time.Millisecond
)

// TestHelperProcess is not a test: it is the child process the other tests start.
func TestHelperProcess(t *testing.T) {
	switch os.Getenv(helperEnv) {
	case "sleep":
		time.Sleep(helperLifetime)
		os.Exit(0)
	case "spawn":
		// waits for the go-ahead so the parent attaches the job first, then starts a sleeper and exits
		if _, err := bufio.NewReader(os.Stdin).ReadString('\n'); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		child, err := helperCmd("sleep")
		if err == nil {
			err = child.Start()
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Println(child.Process.Pid)
		os.Exit(0)
	case "alloc":
		// waits for the go-ahead so the parent attaches the job first, then commits and holds allocBytes
		if _, err := bufio.NewReader(os.Stdin).ReadString('\n'); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		buf := make([]byte, allocBytes)
		for i := 0; i < len(buf); i += 4096 {
			buf[i] = 1
		}
		fmt.Println("ready")
		time.Sleep(helperLifetime)
		runtime.KeepAlive(buf)
		os.Exit(0)
	case "spinchild":
		// waits for the go-ahead so the parent attaches the job first, then runs a spinner to its exit and idles
		if _, err := bufio.NewReader(os.Stdin).ReadString('\n'); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		child, err := helperCmd("spinbrief")
		if err == nil {
			err = child.Run()
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Println("done")
		time.Sleep(helperLifetime)
		os.Exit(0)
	case "spinbrief":
		// spins until it has used briefSpinCPU of its own, so the amount does not depend on the machine's load
		self := windows.CurrentProcess()
		for {
			var created, exited, kernel, user windows.Filetime
			if err := windows.GetProcessTimes(self, &created, &exited, &kernel, &user); err != nil {
				os.Exit(1)
			}
			// the times are durations in 100 ns units, not instants: Filetime.Nanoseconds would shift them by the epoch
			ticks := (uint64(kernel.HighDateTime)<<32 | uint64(kernel.LowDateTime)) + (uint64(user.HighDateTime)<<32 | uint64(user.LowDateTime))
			if time.Duration(ticks)*filetimeUnit >= briefSpinCPU {
				os.Exit(0)
			}
		}
	case "spin":
		deadline := time.Now().Add(helperLifetime)
		for time.Now().Before(deadline) {
		}
		os.Exit(0)
	}
}

func helperCmd(mode string) (*exec.Cmd, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(exe, "-test.run=^TestHelperProcess$")
	cmd.Env = append(os.Environ(), helperEnv+"="+mode)
	return cmd, nil
}

func startSleeper(t *testing.T) *exec.Cmd {
	t.Helper()
	cmd, err := helperCmd("sleep")
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting sleeper: %v", err)
	}
	t.Cleanup(func() {
		cmd.Process.Kill()
		cmd.Wait()
	})
	return cmd
}

// attachRegistered closes the job at cleanup, so a test that closes it itself must not use this.
func attachRegistered(t *testing.T, cmd *exec.Cmd, o Owner) uintptr {
	t.Helper()
	job, err := Attach(cmd.Process)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	Register(job, cmd.Process.Pid, o)
	t.Cleanup(func() { Close(job) })
	return job
}

func assignToJob(t *testing.T, job uintptr, pid int) {
	t.Helper()
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(pid))
	if err != nil {
		t.Fatalf("OpenProcess(%d): %v", pid, err)
	}
	defer windows.CloseHandle(h)
	if err := windows.AssignProcessToJobObject(windows.Handle(job), h); err != nil {
		t.Fatalf("AssignProcessToJobObject(%d): %v", pid, err)
	}
}

// isRunning is false for an exited process even while a handle keeps its object alive.
func isRunning(pid int) bool {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	ev, err := windows.WaitForSingleObject(h, 0)
	return err == nil && ev == uint32(windows.WAIT_TIMEOUT)
}

func waitForExit(t *testing.T, pid int) {
	t.Helper()
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return
	}
	defer windows.CloseHandle(h)
	if ev, err := windows.WaitForSingleObject(h, uint32(exitTimeout.Milliseconds())); err != nil || ev != windows.WAIT_OBJECT_0 {
		t.Fatalf("pid %d did not exit: %d %v", pid, ev, err)
	}
}

func findLiveJob(o Owner) (LiveJob, bool) {
	for _, lj := range LiveJobs() {
		if lj.Owner == o {
			return lj, true
		}
	}
	return LiveJob{}, false
}

// a descendant born into the job stays a member after its parent exits, and killing the job ends it: what keeps
// an agent's processes from outliving its closed block
func TestMembersAndKillTreeReachAnOrphanedGrandchild(t *testing.T) {
	mid, err := helperCmd("spawn")
	if err != nil {
		t.Fatal(err)
	}
	stdin, err := mid.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := mid.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := mid.Start(); err != nil {
		t.Fatalf("starting middle process: %v", err)
	}
	defer func() {
		mid.Process.Kill()
		mid.Wait()
	}()
	job, err := Attach(mid.Process)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	defer Close(job)

	if _, err := stdin.Write([]byte("\n")); err != nil {
		t.Fatal(err)
	}
	sc := bufio.NewScanner(stdout)
	if !sc.Scan() {
		t.Fatalf("middle process printed no pid: %v", sc.Err())
	}
	grandchild, err := strconv.Atoi(strings.TrimSpace(sc.Text()))
	if err != nil {
		t.Fatalf("parsing grandchild pid %q: %v", sc.Text(), err)
	}
	waitForExit(t, mid.Process.Pid)

	members, err := Members(job)
	if err != nil {
		t.Fatalf("Members: %v", err)
	}
	if !slices.Contains(members, grandchild) {
		t.Fatalf("Members = %v, missing orphaned grandchild %d", members, grandchild)
	}
	if !isRunning(grandchild) {
		t.Fatalf("grandchild %d is not running", grandchild)
	}

	KillTree(job)
	waitForExit(t, grandchild)
}

func TestLiveJobsDropsClosedJob(t *testing.T) {
	var logs bytes.Buffer
	prevLog := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(prevLog)

	cmd := startSleeper(t)
	pid := cmd.Process.Pid
	job, err := Attach(cmd.Process)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	o := Owner{Kind: OwnerKind_Block, Id: "test-livejobs-drops-closed"}
	Register(job, pid, o)

	lj, ok := findLiveJob(o)
	if !ok {
		t.Fatal("registered job missing from LiveJobs")
	}
	if lj.RootPid != pid || !slices.Contains(lj.Members, pid) {
		t.Fatalf("LiveJob = %+v, want root and member %d", lj, pid)
	}

	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
				LiveJobs()
			}
		}
	}()
	Close(job)
	close(stop)
	<-done

	if _, ok := findLiveJob(o); ok {
		t.Fatal("closed job still in LiveJobs")
	}
	if logs.Len() > 0 {
		t.Fatalf("LiveJobs logged errors during Close: %s", logs.String())
	}
}

func TestTerminateMemberRefusesNonMember(t *testing.T) {
	member := startSleeper(t)
	stranger := startSleeper(t)
	o := Owner{Kind: OwnerKind_Block, Id: "test-terminate-refuses"}
	attachRegistered(t, member, o)

	if err := TerminateMember(o, stranger.Process.Pid); !errors.Is(err, ErrNotMember) {
		t.Fatalf("TerminateMember(stranger) = %v, want ErrNotMember", err)
	}
	if !isRunning(stranger.Process.Pid) {
		t.Fatal("stranger was terminated")
	}
	if err := TerminateMember(Owner{Kind: OwnerKind_Block, Id: "test-no-such-owner"}, member.Process.Pid); !errors.Is(err, ErrNotMember) {
		t.Fatalf("TerminateMember(unregistered owner) = %v, want ErrNotMember", err)
	}
	if !isRunning(member.Process.Pid) {
		t.Fatal("member was terminated through an owner with no live job")
	}
}

func TestTerminateMemberGone(t *testing.T) {
	cmd := startSleeper(t)
	pid := cmd.Process.Pid
	o := Owner{Kind: OwnerKind_Block, Id: "test-terminate-gone"}
	attachRegistered(t, cmd, o)

	if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	// exited, but the exec handle still keeps the process object alive
	waitForExit(t, pid)
	if err := TerminateMember(o, pid); !errors.Is(err, ErrGone) {
		t.Fatalf("TerminateMember(exited, handle open) = %v, want ErrGone", err)
	}
	// releases the last handle, so the pid no longer opens
	cmd.Wait()
	if err := TerminateMember(o, pid); !errors.Is(err, ErrGone) {
		t.Fatalf("TerminateMember(exited, released) = %v, want ErrGone", err)
	}
}

func TestTerminateMemberKills(t *testing.T) {
	root := startSleeper(t)
	target := startSleeper(t)
	o := Owner{Kind: OwnerKind_Block, Id: "test-terminate-kills"}
	job := attachRegistered(t, root, o)
	assignToJob(t, job, target.Process.Pid)

	if err := TerminateMember(o, target.Process.Pid); err != nil {
		t.Fatalf("TerminateMember: %v", err)
	}
	waitForExit(t, target.Process.Pid)
	target.Wait()
	if code := target.ProcessState.ExitCode(); code != terminateExitCode {
		t.Fatalf("target exit code = %d, want %d", code, terminateExitCode)
	}
	if !isRunning(root.Process.Pid) {
		t.Fatal("the job's other member was terminated")
	}
}

func processExists(pid int) bool {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	windows.CloseHandle(h)
	return true
}

func priorityClass(t *testing.T, pid int) uint32 {
	t.Helper()
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		t.Fatalf("OpenProcess(%d): %v", pid, err)
	}
	defer windows.CloseHandle(h)
	class, err := windows.GetPriorityClass(h)
	if err != nil {
		t.Fatalf("GetPriorityClass(%d): %v", pid, err)
	}
	return class
}

func TestLowerPriorityKeepsKillOnClose(t *testing.T) {
	cmd := startSleeper(t)
	job, err := Attach(cmd.Process)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	blockId := "block-" + strconv.Itoa(cmd.Process.Pid)
	Register(job, cmd.Process.Pid, Owner{Kind: OwnerKind_Block, Id: blockId})
	if err := LowerPriority(blockId); err != nil {
		t.Fatalf("LowerPriority: %v", err)
	}
	if got := priorityClass(t, cmd.Process.Pid); got != windows.BELOW_NORMAL_PRIORITY_CLASS {
		t.Fatalf("priority class = %#x, want BELOW_NORMAL (%#x)", got, windows.BELOW_NORMAL_PRIORITY_CLASS)
	}
	Close(job)
	waitForExit(t, cmd.Process.Pid)
}

func TestLowerPriorityNoLiveJob(t *testing.T) {
	if err := LowerPriority("no-such-block"); !errors.Is(err, ErrNotMember) {
		t.Fatalf("LowerPriority(unregistered block) = %v, want ErrNotMember", err)
	}
}

// startAllocator starts a child in a new (unregistered) job and returns once the child has committed
// allocBytes. The caller closes the job.
func startAllocator(t *testing.T) (*exec.Cmd, uintptr) {
	t.Helper()
	cmd, err := helperCmd("alloc")
	if err != nil {
		t.Fatal(err)
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting allocator: %v", err)
	}
	t.Cleanup(func() {
		cmd.Process.Kill()
		cmd.Wait()
	})
	job, err := Attach(cmd.Process)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	if _, err := stdin.Write([]byte("\n")); err != nil {
		t.Fatal(err)
	}
	sc := bufio.NewScanner(stdout)
	if !sc.Scan() || sc.Text() != "ready" {
		t.Fatalf("allocator did not report ready: %q %v", sc.Text(), sc.Err())
	}
	return cmd, job
}

func findUsage(o Owner) (JobUsage, bool) {
	for _, u := range LiveUsage() {
		if u.Owner == o {
			return u, true
		}
	}
	return JobUsage{}, false
}

func TestLiveUsageReportsChildMemory(t *testing.T) {
	cmd, job := startAllocator(t)
	o := Owner{Kind: OwnerKind_Block, Id: "test-liveusage"}
	Register(job, cmd.Process.Pid, o)
	defer Close(job)

	u, ok := findUsage(o)
	if !ok {
		t.Fatal("registered job missing from LiveUsage")
	}
	if u.RootPid != cmd.Process.Pid || u.Current < allocBytes {
		t.Fatalf("JobUsage = %+v, want root %d and Current >= %d", u, cmd.Process.Pid, allocBytes)
	}
}

func TestCloseHookGetsPeak(t *testing.T) {
	type call struct {
		owner   Owner
		rootPid int
		stats   JobStats
	}
	var calls []call
	SetCloseHook(func(o Owner, rootPid int, stats JobStats) {
		calls = append(calls, call{o, rootPid, stats})
	})
	defer SetCloseHook(nil)

	unregistered, unregJob := startAllocator(t)
	Close(unregJob)
	waitForExit(t, unregistered.Process.Pid)
	if len(calls) != 0 {
		t.Fatalf("hook fired for an unregistered job: %+v", calls)
	}

	cmd, job := startAllocator(t)
	o := Owner{Kind: OwnerKind_RunCmd, Id: "test-closehook", Cmd: "Verify", Task: "2"}
	Register(job, cmd.Process.Pid, o)
	Close(job)
	if len(calls) != 1 {
		t.Fatalf("hook fired %d times, want 1: %+v", len(calls), calls)
	}
	if c := calls[0]; c.owner != o || c.rootPid != cmd.Process.Pid || c.stats.Peak < allocBytes {
		t.Fatalf("hook got %+v, want owner %+v, root %d, peak >= %d", c, o, cmd.Process.Pid, allocBytes)
	}
	if c := calls[0]; c.stats.CPU <= 0 {
		t.Fatalf("hook stats %+v: want cpu > 0 for a child that allocated 256 MiB", c.stats)
	}
}

// a child busy on one core for the job's whole registered life: its CPU time is on the order of its wall time (a
// loaded machine gives it less than all of it)
func TestCloseHookGetsCPUAndWallOfASpinningTree(t *testing.T) {
	var got JobStats
	SetCloseHook(func(_ Owner, _ int, s JobStats) { got = s })
	defer SetCloseHook(nil)

	cmd, err := helperCmd("spin")
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting spinner: %v", err)
	}
	t.Cleanup(func() {
		cmd.Process.Kill()
		cmd.Wait()
	})
	job, err := Attach(cmd.Process)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	registered := time.Now()
	Register(job, cmd.Process.Pid, Owner{Kind: OwnerKind_Block, Id: "test-cpu-stats"})
	// a loaded machine gives the spinner no set share of a core, so wait for CPU to show rather than assert a rate
	var u JobUsage
	for deadline := time.Now().Add(10 * time.Second); u.CPU < cpuSampleWindow/5; {
		if time.Now().After(deadline) {
			t.Fatalf("live usage CPU = %v after 10s of spinning, want it to rise", u.CPU)
		}
		time.Sleep(50 * time.Millisecond)
		u, _ = findUsage(Owner{Kind: OwnerKind_Block, Id: "test-cpu-stats"})
	}
	Close(job)
	if lived := time.Since(registered); got.Wall > lived {
		t.Fatalf("wall = %v, want at most the %v the job was registered", got.Wall, lived)
	}
	if got.CPU < u.CPU || got.CPU > got.Wall*2 {
		t.Fatalf("cpu = %v for wall %v: want at least the live reading %v and on the order of wall at most", got.CPU, got.Wall, u.CPU)
	}
}

func cpuTime(t *testing.T, pid int) time.Duration {
	t.Helper()
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		t.Fatalf("OpenProcess(%d): %v", pid, err)
	}
	defer windows.CloseHandle(h)
	var created, exited, kernel, user windows.Filetime
	if err := windows.GetProcessTimes(h, &created, &exited, &kernel, &user); err != nil {
		t.Fatalf("GetProcessTimes(%d): %v", pid, err)
	}
	return time.Duration(kernel.Nanoseconds() + user.Nanoseconds())
}

const cpuSampleWindow = 500 * time.Millisecond

func TestSuspendResume(t *testing.T) {
	cmd, err := helperCmd("spin")
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting spinner: %v", err)
	}
	t.Cleanup(func() {
		cmd.Process.Kill()
		cmd.Wait()
	})
	pid := cmd.Process.Pid
	o := Owner{Kind: OwnerKind_Block, Id: "test-suspend-resume"}
	attachRegistered(t, cmd, o)

	if n, err := Suspend(o); err != nil || n != 1 {
		t.Fatalf("Suspend = %d, %v; want 1, nil", n, err)
	}
	before := cpuTime(t, pid)
	time.Sleep(cpuSampleWindow)
	if after := cpuTime(t, pid); after != before {
		t.Fatalf("suspended child's CPU time advanced: %v -> %v", before, after)
	}
	if n, err := Suspend(o); err != nil || n != 0 {
		t.Fatalf("second Suspend = %d, %v; want 0, nil", n, err)
	}

	if err := Resume(o); err != nil {
		t.Fatalf("Resume: %v", err)
	}
	before = cpuTime(t, pid)
	time.Sleep(cpuSampleWindow)
	if after := cpuTime(t, pid); after <= before {
		t.Fatalf("resumed child's CPU time did not advance: %v -> %v (a second Suspend double-counted?)", before, after)
	}

	if _, err := Suspend(Owner{Kind: OwnerKind_Block, Id: "test-no-such-owner"}); !errors.Is(err, ErrNotMember) {
		t.Fatalf("Suspend(unregistered owner) = %v, want ErrNotMember", err)
	}
}

func TestKillSuspendedTree(t *testing.T) {
	cmd := startSleeper(t)
	pid := cmd.Process.Pid
	job, err := Attach(cmd.Process)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	o := Owner{Kind: OwnerKind_Block, Id: "test-kill-suspended"}
	Register(job, pid, o)
	if n, err := Suspend(o); err != nil || n != 1 {
		t.Fatalf("Suspend = %d, %v; want 1, nil", n, err)
	}

	KillTree(job)
	Close(job)
	waitForExit(t, pid)
	// releases exec's handle; a suspend handle still open would keep the process object (and pid) alive
	cmd.Wait()
	if processExists(pid) {
		t.Fatalf("pid %d still opens after Close: its suspend handle was not released", pid)
	}
	if n, err := Suspend(o); !errors.Is(err, ErrNotMember) || n != 0 {
		t.Fatalf("Suspend after Close = %d, %v; want 0, ErrNotMember", n, err)
	}
}

// a pause of a worker reaches the commands its owned jobs run outside its job; a kill through the worker's owner
// stays inside its own job
func TestWorkerOwnerReachesItsOwnedJobs(t *testing.T) {
	worker := Owner{Kind: OwnerKind_Block, Id: "test-owned-reach"}
	attachRegistered(t, startSleeper(t), worker)
	jobCmd := startSleeper(t)
	attachRegistered(t, jobCmd, Owner{Kind: worker.Kind, Id: worker.Id, Job: "job-1"})

	for range 2 {
		// a second round suspends both again only if Resume released the owned job's handle too
		if n, err := Suspend(worker); err != nil || n != 2 {
			t.Fatalf("Suspend(worker) = %d, %v; want 2 (its own job and its owned job), nil", n, err)
		}
		if err := Resume(worker); err != nil {
			t.Fatalf("Resume: %v", err)
		}
	}
	if err := TerminateMember(worker, jobCmd.Process.Pid); !errors.Is(err, ErrNotMember) {
		t.Fatalf("TerminateMember(worker, owned job's pid) = %v, want ErrNotMember", err)
	}
}

// a check a worker runs as an owned job keeps the priority it would have had inside the worker's job
func TestOwnedJobFollowsItsWorkersPriority(t *testing.T) {
	own := priorityClass(t, os.Getpid())
	cases := []struct {
		name  string
		lower bool
		want  uint32
	}{
		{"lowered worker", true, windows.BELOW_NORMAL_PRIORITY_CLASS},
		{"worker never lowered", false, own},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			worker := Owner{Kind: OwnerKind_Block, Id: "test-owned-priority-" + c.name}
			attachRegistered(t, startSleeper(t), worker)
			if c.lower {
				if err := LowerPriority(worker.Id); err != nil {
					t.Fatalf("LowerPriority: %v", err)
				}
			}
			jobCmd := startSleeper(t)
			attachRegistered(t, jobCmd, Owner{Kind: worker.Kind, Id: worker.Id, Job: "job-1"})
			if got := priorityClass(t, jobCmd.Process.Pid); got != c.want {
				t.Fatalf("owned job's priority class = %#x, want %#x", got, c.want)
			}
		})
	}
}

// the reason AttachForAccounting exists: a process the member starts after the attach, and that exits before anyone
// reads the job, still has its CPU counted
func TestAccountingJobCountsAnExitedLaterChild(t *testing.T) {
	cmd, err := helperCmd("spinchild")
	if err != nil {
		t.Fatal(err)
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting spinchild: %v", err)
	}
	t.Cleanup(func() {
		cmd.Process.Kill()
		cmd.Wait()
	})
	job, err := AttachForAccounting(cmd.Process.Pid)
	if err != nil {
		t.Fatalf("AttachForAccounting: %v", err)
	}
	t.Cleanup(func() { Close(job) })
	fmt.Fprintln(stdin, "go")
	if line, err := bufio.NewReader(stdout).ReadString('\n'); err != nil || strings.TrimSpace(line) != "done" {
		t.Fatalf("spinchild said %q, %v; want done", line, err)
	}
	cpu, err := JobCPU(job)
	if err != nil {
		t.Fatalf("JobCPU: %v", err)
	}
	if cpu < briefSpinCPU {
		t.Fatalf("job cpu = %v, want at least the exited child's %v", cpu, briefSpinCPU)
	}
	Close(job)
	if !isRunning(cmd.Process.Pid) {
		t.Fatal("closing an accounting job killed its member")
	}
}
