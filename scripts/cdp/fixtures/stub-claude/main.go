//go:build windows

// Stand-in for the claude CLI: an interactive session in its terminal that Arc starts, feeds and reads as it does
// claude, with no model behind it. README.md says what it follows in a message and what it leaves out.
package main

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"golang.org/x/sys/windows"
)

const (
	versionLine = "0.0.0 (stub-claude, Arc's test stand-in)"
	modelName   = "stub-claude"
	// the bound on a wsh command, which a worker's start can hold for a while; claude's Bash tool allows 2 minutes too
	commandTimeout = 2 * time.Minute
	// claude's Bash maximum, which a long command asks for
	scriptTimeout = 10 * time.Minute
	// what the Arc mod raises a lone `wsh job wait` to, past the wait's own slice
	jobWaitTimeout = 5 * time.Minute
	hookTimeout    = 10 * time.Second
	waitPoll       = 250 * time.Millisecond
	// a scenario that never writes the file a worker waits for must not leave the worker running
	waitFileTimeout = 15 * time.Minute
	defaultAnswer   = "Noted."

	pasteStart = "[200~"
	pasteEnd   = "\x1b[201~"
)

// the flags Arc launches claude with, each taking one value. Any other is refused, so a launch this does not stand in
// for fails where it is seen.
var valueFlags = map[string]bool{
	"--session-id": true, "--resume": true, "--permission-mode": true, "--model": true, "--effort": true,
	"--tools": true, "--system-prompt": true, "--append-system-prompt": true,
}

var (
	waitFileRe = regexp.MustCompile("Wait until the file `([^`]+)` exists")
	answerRe   = regexp.MustCompile("(?m)answer with exactly `([^`]+)`")
	fenceRe    = regexp.MustCompile("(?s)```([a-z]*)\n(.*?)```")
	// the one command an Arc line itself tells its reader to run: a worker's notice
	readAnswerRe = regexp.MustCompile(`read its answer with (wsh agents read \S+)`)
	// what wsh job run and wsh job wait name when the job outlives one slice of the wait
	jobWaitRe = regexp.MustCompile("`(wsh job wait \\S+)`")
	slugRe    = regexp.MustCompile(`[^A-Za-z0-9]`)
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintf(os.Stderr, "stub-claude: %v\r\n", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 1 && args[0] == "--version" {
		fmt.Println(versionLine)
		return nil
	}
	flags, prompt, err := parseArgs(args)
	if err != nil {
		return err
	}
	s, err := openSession(flags)
	if err != nil {
		return err
	}
	if err := rawConsole(); err != nil {
		return err
	}
	fmt.Printf("stub-claude: session %s\r\n", s.id)
	if s.resumed {
		s.hook("SessionStart", map[string]any{"source": "resume"})
	}
	messages := make(chan string, 16)
	go readMessages(bufio.NewReader(os.Stdin), messages)
	if prompt != "" {
		s.turn(prompt)
	}
	for text := range messages {
		s.turn(text)
	}
	return nil
}

func parseArgs(args []string) (flags map[string]string, prompt string, err error) {
	flags = map[string]string{}
	for i := 0; i < len(args); i++ {
		switch {
		case valueFlags[args[i]]:
			if i+1 == len(args) {
				return nil, "", fmt.Errorf("%s needs a value", args[i])
			}
			flags[args[i]] = args[i+1]
			i++
		case strings.HasPrefix(args[i], "-"):
			return nil, "", fmt.Errorf("it does not stand in for %s", args[i])
		case prompt != "":
			return nil, "", fmt.Errorf("a second prompt %q", args[i])
		default:
			prompt = args[i]
		}
	}
	return flags, prompt, nil
}

type session struct {
	id, cwd, transcript, permissionMode string
	resumed                             bool
	lastUuid                            string
	calls                               int
}

func openSession(flags map[string]string) (*session, error) {
	config := os.Getenv("CLAUDE_CONFIG_DIR")
	if config == "" {
		return nil, errors.New("CLAUDE_CONFIG_DIR is not set, and it never writes in the real ~/.claude")
	}
	cwd, err := os.Getwd()
	if err != nil {
		return nil, err
	}
	s := &session{id: flags["--session-id"], cwd: cwd, permissionMode: flags["--permission-mode"]}
	if resume := flags["--resume"]; resume != "" {
		s.id, s.resumed = resume, true
	}
	if s.id == "" {
		s.id = newUuid()
	}
	s.transcript = filepath.Join(config, "projects", slugRe.ReplaceAllString(cwd, "-"), s.id+".jsonl")
	if s.resumed {
		if _, err := os.Stat(s.transcript); err != nil {
			return nil, fmt.Errorf("no conversation found with session ID %s: %w", s.id, err)
		}
		return s, nil
	}
	return s, os.MkdirAll(filepath.Dir(s.transcript), 0o755)
}

// turn runs one message: its wait, its commands, then its answer. The answer is written after the Stop hook, as claude
// does, since Arc waits for it there.
func (s *session) turn(text string) {
	fmt.Printf("\r\n> %s\r\n", strings.ReplaceAll(text, "\n", "\r\n  "))
	s.hook("UserPromptSubmit", map[string]any{"prompt": text})
	s.record("user", map[string]any{"role": "user", "content": text})

	answer := defaultAnswer
	if m := waitFileRe.FindStringSubmatch(text); m != nil {
		answer = s.tool("cat '"+m[1]+"'", func() (string, error) { return waitForFile(m[1]) })
	}
	for _, c := range callsIn(text) {
		out := s.tool(c.command, c.run)
		// a worker continues a job's wait in the same turn, as the call's output says to
		for m := jobWaitRe.FindStringSubmatch(out); m != nil; m = jobWaitRe.FindStringSubmatch(out) {
			wait := m[1]
			out = s.tool(wait, func() (string, error) { return runWsh(wait, jobWaitTimeout) })
		}
	}
	if m := answerRe.FindStringSubmatch(text); m != nil {
		answer = m[1]
	}
	s.hook("Stop", nil)
	s.say(map[string]any{"type": "text", "text": answer})
	fmt.Printf("%s\r\n", strings.ReplaceAll(answer, "\n", "\r\n"))
}

// call is one Bash call a message tells its reader to make.
type call struct {
	command string
	run     func() (string, error)
}

// callsIn lists the Bash calls a message tells its reader to make: each ```bash block as one script, the lines of its
// other fenced blocks that start with wsh, and the read a worker's notice names. Nothing else is run.
func callsIn(text string) []call {
	var out []call
	for _, block := range fenceRe.FindAllStringSubmatch(text, -1) {
		if block[1] == "bash" {
			script := strings.TrimSuffix(block[2], "\n")
			out = append(out, call{script, func() (string, error) { return runScript(script) }})
			continue
		}
		for line := range strings.SplitSeq(block[2], "\n") {
			if line = strings.TrimSpace(line); strings.HasPrefix(line, "wsh ") {
				out = append(out, call{line, func() (string, error) { return runWsh(line, commandTimeout) }})
			}
		}
	}
	for _, m := range readAnswerRe.FindAllStringSubmatch(text, -1) {
		out = append(out, call{m[1], func() (string, error) { return runWsh(m[1], commandTimeout) }})
	}
	return out
}

// tool runs one Bash call, with the records and hooks claude leaves around it, and returns its output.
func (s *session) tool(command string, do func() (string, error)) string {
	s.calls++
	id := fmt.Sprintf("toolu_stub%s%03d", s.id[:8], s.calls)
	input := map[string]any{"command": command}
	call := map[string]any{"tool_name": "Bash", "tool_use_id": id, "tool_input": input}
	s.say(map[string]any{"type": "tool_use", "id": id, "name": "Bash", "input": input})
	s.hook("PreToolUse", call)
	fmt.Printf("$ %s\r\n", command)
	out, err := do()
	out = strings.TrimSpace(out)
	event := "PostToolUse"
	var exit *exec.ExitError
	switch {
	case errors.As(err, &exit):
		// as claude records a command that failed
		event, out = "PostToolUseFailure", strings.TrimSpace(fmt.Sprintf("Exit code %d\n%s", exit.ExitCode(), out))
	case err != nil:
		event, out = "PostToolUseFailure", strings.TrimSpace(out+"\n"+err.Error())
	}
	fmt.Printf("%s\r\n", strings.ReplaceAll(out, "\n", "\r\n"))
	s.record("user", map[string]any{"role": "user", "content": []any{
		map[string]any{"type": "tool_result", "tool_use_id": id, "content": out, "is_error": err != nil},
	}})
	s.hook(event, call)
	return out
}

func runWsh(command string, timeout time.Duration) (string, error) {
	words, err := splitWords(command)
	if err != nil {
		return "", err
	}
	return runCommand(words, nil, timeout)
}

// runScript runs a bash block as one script, in Git Bash as claude's Bash tool does on Windows.
func runScript(script string) (string, error) {
	bash := shellutil.FindGitBash(nil, false)
	if bash == "" {
		return "", errors.New("no Git Bash found")
	}
	return runCommand([]string{bash, "-c", script}, nil, scriptTimeout)
}

func waitForFile(path string) (string, error) {
	for deadline := time.Now().Add(waitFileTimeout); time.Now().Before(deadline); time.Sleep(waitPoll) {
		if b, err := os.ReadFile(path); err == nil && len(b) > 0 {
			return string(b), nil
		}
	}
	return "", fmt.Errorf("%s did not appear within %s", path, waitFileTimeout)
}

// hook reports a lifecycle event the way the hooks Arc installs do: its payload on the stdin of `wsh agent-hook`.
func (s *session) hook(event string, extra map[string]any) {
	payload := map[string]any{
		"hook_event_name": event, "session_id": s.id, "transcript_path": s.transcript, "cwd": s.cwd,
		"permission_mode": s.permissionMode,
	}
	maps.Copy(payload, extra)
	raw, err := json.Marshal(payload)
	if err == nil {
		_, err = runCommand([]string{"wsh", "agent-hook"}, raw, hookTimeout)
	}
	if err != nil {
		fmt.Printf("stub-claude: the %s hook failed: %v\r\n", event, err)
	}
}

func runCommand(words []string, stdin []byte, timeout time.Duration) (string, error) {
	cmd := exec.Command(words[0], words[1:]...)
	cmd.Stdin = bytes.NewReader(stdin)
	// claude names itself to what it starts, and Arc reads the hook's parent by it
	cmd.Env = append(os.Environ(), "CLAUDE_PID="+strconv.Itoa(os.Getpid()))
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := cmd.Start(); err != nil {
		return "", err
	}
	timer := time.AfterFunc(timeout, func() { cmd.Process.Kill() })
	defer timer.Stop()
	err := cmd.Wait()
	return out.String(), err
}

// say writes one assistant record, which holds one block as claude's do.
func (s *session) say(block map[string]any) {
	s.record("assistant", map[string]any{
		"id": "msg_" + newUuid(), "type": "message", "role": "assistant", "model": modelName, "content": []any{block},
		"usage": map[string]any{"input_tokens": 0, "output_tokens": 0},
	})
}

func (s *session) record(kind string, message map[string]any) {
	id := newUuid()
	rec := map[string]any{
		"type": kind, "uuid": id, "parentUuid": nil, "sessionId": s.id, "cwd": s.cwd, "isSidechain": false,
		"timestamp": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"), "message": message,
	}
	if s.lastUuid != "" {
		rec["parentUuid"] = s.lastUuid
	}
	s.lastUuid = id
	if err := appendLine(s.transcript, rec); err != nil {
		fmt.Printf("stub-claude: writing the transcript: %v\r\n", err)
	}
}

func appendLine(path string, rec any) error {
	line, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(append(line, '\n'))
	return err
}

// splitWords splits a command at its spaces, keeping what quotes hold together. A backslash is an ordinary character.
func splitWords(command string) ([]string, error) {
	var words []string
	var word strings.Builder
	var quote rune
	inWord := false
	for _, r := range command {
		switch {
		case quote != 0 && r == quote:
			quote = 0
		case quote == 0 && (r == '"' || r == '\''):
			quote, inWord = r, true
		case quote == 0 && r == ' ':
			if inWord {
				words = append(words, word.String())
				word.Reset()
				inWord = false
			}
		default:
			word.WriteRune(r)
			inWord = true
		}
	}
	if quote != 0 {
		return nil, fmt.Errorf("an open quote in %q", command)
	}
	if inWord {
		words = append(words, word.String())
	}
	return words, nil
}

// rawConsole has the terminal hand over each key as it comes, escape sequences included: a pasted message is told from
// typed keys by its brackets.
func rawConsole() error {
	in := windows.Handle(os.Stdin.Fd())
	var mode uint32
	if err := windows.GetConsoleMode(in, &mode); err != nil {
		return fmt.Errorf("it runs in a terminal only: %w", err)
	}
	mode &^= windows.ENABLE_ECHO_INPUT | windows.ENABLE_LINE_INPUT | windows.ENABLE_PROCESSED_INPUT
	if err := windows.SetConsoleMode(in, mode|windows.ENABLE_VIRTUAL_TERMINAL_INPUT); err != nil {
		return err
	}
	// asks the terminal for bracketed paste, as claude does
	fmt.Print("\x1b[?2004h")
	return nil
}

// readMessages sends each message submitted at the prompt: what was typed or pasted before an Enter. Other escape
// sequences, such as a terminal's focus reports, are dropped.
func readMessages(in *bufio.Reader, messages chan<- string) {
	defer close(messages)
	var typed strings.Builder
	for {
		r, _, err := in.ReadRune()
		if err != nil {
			return
		}
		switch {
		case r == '\x1b':
			if seq := readEscape(in); seq == pasteStart {
				typed.WriteString(readPaste(in))
			}
		case r == '\r' || r == '\n':
			if text := strings.TrimSpace(typed.String()); text != "" {
				messages <- text
			}
			typed.Reset()
		case r >= ' ':
			typed.WriteRune(r)
		}
	}
}

// readEscape is a control sequence without its ESC, through its final byte.
func readEscape(in *bufio.Reader) string {
	var seq strings.Builder
	for {
		b, err := in.ReadByte()
		if err != nil {
			return ""
		}
		seq.WriteByte(b)
		if seq.Len() == 1 && b != '[' {
			return seq.String()
		}
		if seq.Len() > 1 && b >= '@' && b <= '~' {
			return seq.String()
		}
	}
}

func readPaste(in *bufio.Reader) string {
	var text strings.Builder
	for !strings.HasSuffix(text.String(), pasteEnd) {
		r, _, err := in.ReadRune()
		if err != nil {
			break
		}
		// a terminal sends a pasted line break as a carriage return
		if r == '\r' {
			r = '\n'
		}
		text.WriteRune(r)
	}
	return strings.TrimSuffix(text.String(), pasteEnd)
}

func newUuid() string {
	var b [16]byte
	rand.Read(b[:])
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}
