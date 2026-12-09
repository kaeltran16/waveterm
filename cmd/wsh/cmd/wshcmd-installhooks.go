// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"bytes"
	"context"
	"embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"github.com/wavetermdev/waveterm/pkg/claudemod"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
)

// managedHook is one (event, matcher) hook Arc owns in the user's settings.json.
type managedHook struct {
	Event   string
	Matcher string // "" => no matcher key (matches all)
	Args    string // wsh subcommand + flags, e.g. "agent-hook", "ask", "ask --clear"
	Timeout int
	// Async runs the hook in the background, so claude does not wait for it. Only the reports that
	// fire on every tool call take it: the rest fire once a turn, and a headless claude kills an async
	// hook still running at teardown, which would lose a Stop.
	Async bool
}

// order is deterministic so re-runs produce stable output
var managedHooks = []managedHook{
	{Event: "PreToolUse", Args: "agent-hook", Timeout: 10, Async: true},
	{Event: "PreToolUse", Matcher: "AskUserQuestion", Args: "ask", Timeout: 3600},
	{Event: "PostToolUse", Args: "agent-hook", Timeout: 10, Async: true},
	// a call that ran and failed fires this instead of PostToolUse; it retires a request answered in the terminal
	{Event: "PostToolUseFailure", Args: "agent-hook", Timeout: 10, Async: true},
	{Event: "PostToolUse", Matcher: "AskUserQuestion", Args: "ask --clear", Timeout: 10},
	{Event: "Notification", Args: "agent-hook", Timeout: 10},
	// synchronous, prints nothing and never exits 2, so claude always shows its own dialog; the cockpit only
	// projects the request
	{Event: "PermissionRequest", Args: "permission", Timeout: 10},
	{Event: "Stop", Args: "agent-hook", Timeout: 10},
	{Event: "UserPromptSubmit", Args: "agent-hook", Timeout: 10},
	// a compaction reports working and its end reports idle: the wake adapter types a lead's handoff
	// /compact as a wake that working confirms, and holds later wakes until the session is back
	{Event: "PreCompact", Args: "agent-hook", Timeout: 10},
	{Event: "SessionStart", Matcher: "compact", Args: "agent-hook", Timeout: 10},
	// a compaction drops a lead's launch prompt, so its orchestration rules come back in its place
	{Event: "SessionStart", Matcher: "compact", Args: "jarvis dag rules --inject", Timeout: 15},
	// and a handed-off conductor's opening: its initiative, kickoff file and the re-read due before its next call
	{Event: "SessionStart", Matcher: "compact", Args: "effort reground --inject", Timeout: 15},
	// /clear opens a new transcript: report it now so the cockpit follows the new file before the next prompt
	{Event: "SessionStart", Matcher: "clear", Args: "agent-hook", Timeout: 10},
	// a resumed session (claude --resume, or /resume) shows its history before its first prompt
	{Event: "SessionStart", Matcher: "resume", Args: "agent-hook", Timeout: 10},
	// the Arc primer, on every source, compact included: the summary drops what the session started with
	{Event: "SessionStart", Args: "agent-hook --skill-context", Timeout: 10},
	// the shell outlives claude, so only this report tells the roster the session is gone
	{Event: "SessionEnd", Args: "agent-hook", Timeout: 10},
}

func managedEventOrder() []string {
	seen := map[string]bool{}
	var order []string
	for _, mh := range managedHooks {
		if !seen[mh.Event] {
			seen[mh.Event] = true
			order = append(order, mh.Event)
		}
	}
	return order
}

// managedEventScan is every event the merge and the health check must visit: the events Arc manages
// now, then any other event already in the file. Visiting the file's own events is what lets a hook
// Arc wrote under an event it no longer manages still be pruned — when agent-memory-hook was removed
// it took SessionEnd out of managedHooks entirely, and a scan over managedHooks alone would never
// look at the stale group again. Extras are sorted so output stays deterministic across runs.
func managedEventScan(hooks map[string]any) []string {
	order := managedEventOrder()
	managed := map[string]bool{}
	for _, e := range order {
		managed[e] = true
	}
	extra := make([]string, 0, len(hooks))
	for e := range hooks {
		if !managed[e] {
			extra = append(extra, e)
		}
	}
	sort.Strings(extra)
	return append(order, extra...)
}

// isManagedCommand reports whether a hook command string is one Arc wrote: the first
// token's basename starts with "wsh" and the remaining args are exactly one of our
// subcommands. Path- and version-independent so app updates self-heal.
func isManagedCommand(command string) bool {
	exe, rest := splitFirstToken(command)
	if exe == "" {
		return false
	}
	base := strings.ToLower(filepath.Base(exe))
	if !strings.HasPrefix(base, "wsh") {
		return false
	}
	switch strings.TrimSpace(rest) {
	// the agent-memory-* entries name removed subcommands and stay listed so a reinstall still
	// recognizes — and therefore strips — a hook an older Arc wrote
	case "agent-hook", "agent-hook --skill-context", "ask", "ask --clear", "permission", "jarvis dag rules --inject", "effort reground --inject",
		"agent-memory-hook", "agent-memory-project", "agent-memory-project --inject":
		return true
	}
	return false
}

// splitFirstToken splits a command string into its first token (respecting a leading
// double-quoted path) and the remainder.
func splitFirstToken(command string) (string, string) {
	command = strings.TrimSpace(command)
	if command == "" {
		return "", ""
	}
	if command[0] == '"' {
		if end := strings.IndexByte(command[1:], '"'); end >= 0 {
			return command[1 : 1+end], strings.TrimSpace(command[end+2:])
		}
		return command[1:], ""
	}
	if sp := strings.IndexByte(command, ' '); sp >= 0 {
		return command[:sp], strings.TrimSpace(command[sp+1:])
	}
	return command, ""
}

func quotePath(p string) string {
	return `"` + p + `"`
}

//go:embed all:claude-mod all:claude-view-mod
var claudeModFS embed.FS

// claudeMods are the embedded mods' directories, written by `task sync:claudemod` from claude/arc-mod and
// claude/arc-view-mod. The view mod is its own plugin because claude never runs a plugin's render hook on a
// transcript row that plugin raised.
var claudeMods = []string{"claude-mod", "claude-view-mod"}

// retiredClaudeMods are mods an earlier build installed and this one no longer ships. Left alone, their
// CLAUDE_CODE_PLUGIN_DIRS entries would read as the user's own and keep loading the last copy, so install
// drops the entries and deletes the folders.
var retiredClaudeMods = []string{"claude-skim-mod"}

const claudePluginDirsVar = "CLAUDE_CODE_PLUGIN_DIRS"

// claudeModDirs is where the Arc Claude mods are installed, in claudeMods' order: fixed and versionless
// like wavebase.StableWshPath, so the CLAUDE_CODE_PLUGIN_DIRS entries naming them never go stale.
func claudeModDirs(home string) []string {
	return arcModDirs(home, claudeMods)
}

func arcModDirs(home string, names []string) []string {
	dirs := make([]string, len(names))
	for i, name := range names {
		dirs[i] = filepath.Join(home, ".arc", name)
	}
	return dirs
}

// isRetiredClaudeModDir reports whether dir is where an earlier build installed a mod in retiredClaudeMods.
func isRetiredClaudeModDir(dir string) bool {
	return filepath.Base(filepath.Dir(dir)) == ".arc" && slices.Contains(retiredClaudeMods, filepath.Base(dir))
}

// removeRetiredClaudeMods deletes the retired mods' folders. Called only once settings no longer name them,
// so no claude launch looks for a folder that is gone.
func removeRetiredClaudeMods(home string) {
	for _, dir := range arcModDirs(home, retiredClaudeMods) {
		if err := os.RemoveAll(dir); err != nil {
			fmt.Fprintf(os.Stderr, "removing retired Claude mod %s: %v\n", dir, err)
		}
	}
}

// installClaudeMod writes the embedded mods into claudeModDirs with the wsh path substituted, and removes
// what an earlier build wrote that this one no longer ships. A file whose bytes already match is left
// alone: every interactive claude session watches its plugin folders and reloads the mod on a write, so
// rewriting on every Arc launch would reload it everywhere.
func installClaudeMod(home, wshExe string) error {
	for i, dir := range claudeModDirs(home) {
		root := claudeMods[i]
		var shipped []string
		err := fs.WalkDir(claudeModFS, root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			body, err := claudeModFS.ReadFile(p)
			if err != nil {
				return fmt.Errorf("reading embedded %s: %w", p, err)
			}
			want := strings.ReplaceAll(string(body), `"__WSH_PATH__"`, jsonString(wshExe))
			rel := strings.TrimPrefix(p, root+"/")
			shipped = append(shipped, rel)
			return writeFileIfChanged(filepath.Join(dir, filepath.FromSlash(rel)), want)
		})
		if err != nil {
			return err
		}
		if err := pruneClaudeMod(dir, shipped); err != nil {
			return err
		}
	}
	return nil
}

// claudeModManifest lists, one slash path per line, the files the last install wrote into a mod folder.
const claudeModManifest = ".arc-installed"

// pruneClaudeMod deletes the files an earlier install wrote into dir that this build no longer ships, then records
// what this one wrote. claude writes its own files there too (.claude-plugin/types, tsconfig.json), so only Arc's
// go: those the manifest names, or, before the first manifest, the files beside the ones this build ships.
func pruneClaudeMod(dir string, shipped []string) error {
	keep := map[string]bool{}
	for _, rel := range shipped {
		keep[rel] = true
	}
	earlier, err := installedClaudeModFiles(dir, shipped)
	if err != nil {
		return err
	}
	for _, rel := range earlier {
		// a hand-edited manifest must not reach outside the folder
		if keep[rel] || !filepath.IsLocal(filepath.FromSlash(rel)) {
			continue
		}
		if err := os.Remove(filepath.Join(dir, filepath.FromSlash(rel))); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("removing %s the mod no longer ships: %w", rel, err)
		}
	}
	sorted := append([]string(nil), shipped...)
	sort.Strings(sorted)
	return writeFileIfChanged(filepath.Join(dir, claudeModManifest), strings.Join(sorted, "\n")+"\n")
}

// installedClaudeModFiles is what an earlier install wrote into dir: its manifest, or for an install from before
// manifests, every file directly inside a folder this build ships a file into. never the root, where claude keeps
// its tsconfig.json
func installedClaudeModFiles(dir string, shipped []string) ([]string, error) {
	body, err := os.ReadFile(filepath.Join(dir, claudeModManifest))
	if err == nil {
		return strings.Fields(string(body)), nil
	}
	if !os.IsNotExist(err) {
		return nil, fmt.Errorf("reading %s: %w", claudeModManifest, err)
	}
	folders := map[string]bool{}
	for _, rel := range shipped {
		if folder := path.Dir(rel); folder != "." {
			folders[folder] = true
		}
	}
	var files []string
	for folder := range folders {
		entries, err := os.ReadDir(filepath.Join(dir, filepath.FromSlash(folder)))
		if err != nil && !os.IsNotExist(err) {
			return nil, fmt.Errorf("listing %s: %w", folder, err)
		}
		for _, e := range entries {
			if !e.IsDir() {
				files = append(files, path.Join(folder, e.Name()))
			}
		}
	}
	return files, nil
}

// writeFileIfChanged writes body to path through a temp file and a rename, unless path already holds it.
func writeFileIfChanged(path, body string) error {
	if cur, err := os.ReadFile(path); err == nil && string(cur) == body {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("creating %s: %w", filepath.Dir(path), err)
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(body), 0o644); err != nil {
		return fmt.Errorf("writing %s: %w", tmp, err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return fmt.Errorf("replacing %s: %w", path, err)
	}
	return nil
}

func samePath(a, b string) bool {
	a, b = filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}

// mergeClaudePluginDirs returns a copy of existing whose env.CLAUDE_CODE_PLUGIN_DIRS lists each of modDirs
// once, last, after the user's own entries in their order, and no retired mod. Claude reads that variable from the user
// settings' env block and loads each folder as --plugin-dir, which covers every launch without touching any.
func mergeClaudePluginDirs(existing map[string]any, modDirs ...string) map[string]any {
	out := map[string]any{}
	if b, err := json.Marshal(existing); err == nil {
		_ = json.Unmarshal(b, &out)
	}
	env, _ := out["env"].(map[string]any)
	if env == nil {
		env = map[string]any{}
	}
	cur, _ := env[claudePluginDirsVar].(string)
	var entries []string
	for _, e := range filepath.SplitList(cur) {
		if e != "" && !listsPath(modDirs, e) && !isRetiredClaudeModDir(e) {
			entries = append(entries, e)
		}
	}
	env[claudePluginDirsVar] = strings.Join(append(entries, modDirs...), string(os.PathListSeparator))
	out["env"] = env
	return out
}

func listsPath(paths []string, want string) bool {
	for _, p := range paths {
		if samePath(p, want) {
			return true
		}
	}
	return false
}

// pluginDirsInclude reports whether env.CLAUDE_CODE_PLUGIN_DIRS already lists every one of modDirs, and no
// retired mod.
func pluginDirsInclude(existing map[string]any, modDirs []string) bool {
	env, _ := existing["env"].(map[string]any)
	cur, _ := env[claudePluginDirsVar].(string)
	listed := filepath.SplitList(cur)
	if slices.ContainsFunc(listed, isRetiredClaudeModDir) {
		return false
	}
	for _, dir := range modDirs {
		if !listsPath(listed, dir) {
			return false
		}
	}
	return true
}

// syncStableWsh makes dst a byte-identical copy of src and leaves an identical copy untouched. The
// previous copy is renamed aside rather than overwritten because Windows refuses to overwrite an exe a
// running hook is executing, but allows renaming it.
func syncStableWsh(src, dst string) error {
	if src == dst {
		return nil
	}
	want, err := os.ReadFile(src)
	if err != nil {
		return fmt.Errorf("reading %s: %w", src, err)
	}
	if cur, err := os.ReadFile(dst); err == nil && bytes.Equal(cur, want) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return fmt.Errorf("creating %s: %w", filepath.Dir(dst), err)
	}
	tmp := dst + ".tmp"
	if err := os.WriteFile(tmp, want, 0o755); err != nil {
		return fmt.Errorf("writing %s: %w", tmp, err)
	}
	old := dst + ".old"
	// a previous swap's copy may still be executing; if it cannot go, the rename below reports it
	_ = os.Remove(old)
	if _, err := os.Stat(dst); err == nil {
		if err := os.Rename(dst, old); err != nil {
			return fmt.Errorf("moving aside %s: %w", dst, err)
		}
	}
	if err := os.Rename(tmp, dst); err != nil {
		_ = os.Rename(old, dst) // restore the previous copy so the hooks keep a binary to run
		return fmt.Errorf("replacing %s: %w", dst, err)
	}
	_ = os.Remove(old) // fails only while the previous copy is still executing; the next sync retries
	return nil
}

// resolveHookWsh returns the wsh path to write into the integrations. A failed refresh keeps an existing
// copy (stale but runnable); only with no copy at all does it fall back to the running binary.
func resolveHookWsh(exe, home string) string {
	stable := wavebase.StableWshPath(home)
	err := syncStableWsh(exe, stable)
	if err == nil {
		return stable
	}
	if _, statErr := os.Stat(stable); statErr == nil {
		fmt.Fprintf(os.Stderr, "keeping the existing %s (refresh failed: %v)\n", stable, err)
		return stable
	}
	fmt.Fprintf(os.Stderr, "naming %s in the hooks (no stable copy: %v)\n", exe, err)
	return exe
}

func buildManagedGroup(mh managedHook, wshExe string) map[string]any {
	hook := map[string]any{
		"type":    "command",
		"command": quotePath(wshExe) + " " + mh.Args,
		"timeout": mh.Timeout,
	}
	if mh.Async {
		hook["async"] = true
	}
	group := map[string]any{"hooks": []any{hook}}
	if mh.Matcher != "" {
		group["matcher"] = mh.Matcher
	}
	return group
}

// withoutManagedHooks returns group with Arc's hooks taken out, and false when nothing else is left in it.
// A group Arc shares with a user's or another tool's hook keeps that hook, so a rewrite only replaces
// Arc's own.
func withoutManagedHooks(group any) (any, bool) {
	gm, ok := group.(map[string]any)
	if !ok {
		return group, true
	}
	hs, ok := gm["hooks"].([]any)
	if !ok {
		return group, true
	}
	var kept []any
	for _, h := range hs {
		hm, ok := h.(map[string]any)
		if ok {
			if c, ok := hm["command"].(string); ok && isManagedCommand(c) {
				continue
			}
		}
		kept = append(kept, h)
	}
	if len(kept) == 0 {
		return nil, false
	}
	gm["hooks"] = kept
	return gm, true
}

// hookTimeout reads a hook's timeout: a float64 once settings.json is parsed, an int in a map built in memory.
func hookTimeout(hm map[string]any) int {
	switch t := hm["timeout"].(type) {
	case float64:
		return int(t)
	case int:
		return t
	}
	return 0
}

// mergeAgentHooks returns a copy of existing with Arc's managed hook entries added or
// refreshed, preserving every other key and every non-managed hook group.
func mergeAgentHooks(existing map[string]any, wshExe string) map[string]any {
	// deep copy via round-trip so the caller's map is never mutated
	out := map[string]any{}
	if b, err := json.Marshal(existing); err == nil {
		_ = json.Unmarshal(b, &out)
	}

	hooks, _ := out["hooks"].(map[string]any)
	if hooks == nil {
		hooks = map[string]any{}
		out["hooks"] = hooks
	}

	for _, event := range managedEventScan(hooks) {
		var kept []any
		if groups, ok := hooks[event].([]any); ok {
			for _, g := range groups {
				if rest, ok := withoutManagedHooks(g); ok {
					kept = append(kept, rest)
				}
			}
		}
		for _, mh := range managedHooks {
			if mh.Event == event {
				kept = append(kept, buildManagedGroup(mh, wshExe))
			}
		}
		// an event left with nothing loses its key rather than becoming null/[]
		if len(kept) == 0 {
			delete(hooks, event)
			continue
		}
		hooks[event] = kept
	}
	return out
}

// isManagedStatusLine reports whether a statusLine command is Arc's wrapper: first token's
// basename starts with "wsh" and the remainder begins with "statusline". Path/version-independent.
func isManagedStatusLine(command string) bool {
	exe, rest := splitFirstToken(command)
	if exe == "" {
		return false
	}
	if !strings.HasPrefix(strings.ToLower(filepath.Base(exe)), "wsh") {
		return false
	}
	return strings.HasPrefix(strings.TrimSpace(rest), "statusline")
}

func encodeInner(inner string) string {
	return base64.StdEncoding.EncodeToString([]byte(inner))
}

func decodeInner(b64 string) string {
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return ""
	}
	return string(data)
}

// recoverInner extracts the base64 --inner= value from a managed statusLine command, decoded
// back to the user's original command (empty string if none / unparseable).
func recoverInner(command string) string {
	_, rest := splitFirstToken(command)
	for _, f := range strings.Fields(strings.TrimSpace(rest)) {
		if strings.HasPrefix(f, "--inner=") {
			return decodeInner(strings.TrimPrefix(f, "--inner="))
		}
	}
	return ""
}

// mergeStatusLine returns a copy of existing with statusLine.command wrapped by Arc's
// "wsh statusline --inner=<b64>", carrying the user's original command so their terminal
// statusline display is unchanged. Idempotent: re-wrapping recovers the original instead of nesting.
func mergeStatusLine(existing map[string]any, wshExe string) map[string]any {
	out := map[string]any{}
	if b, err := json.Marshal(existing); err == nil {
		_ = json.Unmarshal(b, &out)
	}
	sl, _ := out["statusLine"].(map[string]any)
	if sl == nil {
		sl = map[string]any{}
	}
	inner := ""
	if cur, _ := sl["command"].(string); cur != "" {
		if isManagedStatusLine(cur) {
			inner = recoverInner(cur)
		} else {
			inner = cur
		}
	}
	sl["type"] = "command"
	sl["command"] = quotePath(wshExe) + " statusline --inner=" + encodeInner(inner)
	out["statusLine"] = sl
	return out
}

// claudeModsMinVersion is the first Claude Code build the Arc mod was verified on. At or above it the
// mod reports usage and the statusLine wrapper is retired; below it the wrapper stays.
var claudeModsMinVersion = [3]int{2, 1, 287}

const claudeVersionTimeout = 10 * time.Second

// claudeVersionOutput is a var so tests can stand in for the installed claude.
var claudeVersionOutput = func() (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), claudeVersionTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, "claude", "--version").Output()
	return string(out), err
}

var claudeVersionRe = regexp.MustCompile(`^\s*(\d+)\.(\d+)\.(\d+)`)

func parseClaudeVersion(s string) ([3]int, bool) {
	m := claudeVersionRe.FindStringSubmatch(s)
	if m == nil {
		return [3]int{}, false
	}
	var v [3]int
	for i := range v {
		n, err := strconv.Atoi(m[i+1])
		if err != nil {
			return [3]int{}, false
		}
		v[i] = n
	}
	return v, true
}

// claudeSupportsMods reports whether the installed claude loads the Arc mod. No claude, or a version
// that does not parse, keeps the wrapper: a dark usage readout is worse than a wrapped status line.
func claudeSupportsMods() bool {
	out, err := claudeVersionOutput()
	if err != nil {
		return false
	}
	v, ok := parseClaudeVersion(out)
	if !ok {
		return false
	}
	for i := range v {
		if v[i] != claudeModsMinVersion[i] {
			return v[i] > claudeModsMinVersion[i]
		}
	}
	return true
}

// unwrapStatusLine returns a copy of existing with Arc's statusLine wrapper removed: the user's original
// command restored, or statusLine dropped when Arc had added it with none. A statusLine Arc does not
// manage is left alone.
func unwrapStatusLine(existing map[string]any) map[string]any {
	out := map[string]any{}
	if b, err := json.Marshal(existing); err == nil {
		_ = json.Unmarshal(b, &out)
	}
	sl, _ := out["statusLine"].(map[string]any)
	cur, _ := sl["command"].(string)
	if !isManagedStatusLine(cur) {
		return out
	}
	if inner := recoverInner(cur); inner != "" {
		sl["command"] = inner
	} else {
		delete(out, "statusLine")
	}
	return out
}

// configIsHealthy reports whether existing already carries Arc's full managed hook set and, unless
// modsSupported (then no wrapper at all), managed statusLine, all naming wantExe — the path this
// install would write. When true the install skips its
// rewrite, so a working config is not rewritten every launch. A config naming any other binary (a
// versioned build a rebuild will delete, or one already gone) returns false and the caller rewrites it.
func configIsHealthy(existing map[string]any, wantExe string, modDirs []string, modsSupported bool) bool {
	hooks, _ := existing["hooks"].(map[string]any)
	if hooks == nil {
		return false
	}
	// the set must match the managed list exactly: a count alone reads an older build's same-size set,
	// one hook swapped for another, as healthy and never rewrites it
	type hookKey struct{ event, matcher, args string }
	want := make(map[hookKey]managedHook, len(managedHooks))
	for _, mh := range managedHooks {
		want[hookKey{mh.Event, mh.Matcher, mh.Args}] = mh
	}
	for _, event := range managedEventScan(hooks) {
		groups, _ := hooks[event].([]any)
		for _, g := range groups {
			gm, ok := g.(map[string]any)
			if !ok {
				continue
			}
			hs, _ := gm["hooks"].([]any)
			for _, h := range hs {
				hm, ok := h.(map[string]any)
				if !ok {
					continue
				}
				c, _ := hm["command"].(string)
				if !isManagedCommand(c) {
					continue
				}
				exe, rest := splitFirstToken(c)
				if exe != wantExe {
					return false
				}
				matcher, _ := gm["matcher"].(string)
				key := hookKey{event, matcher, strings.TrimSpace(rest)}
				mh, ok := want[key]
				if !ok {
					return false // retired, misplaced, or a duplicate of one already seen
				}
				delete(want, key)
				// a hook written before its async flag or timeout changed is rewritten, like one naming an old binary
				if async, _ := hm["async"].(bool); async != mh.Async || hookTimeout(hm) != mh.Timeout {
					return false
				}
			}
		}
	}
	if len(want) != 0 {
		return false
	}
	if !pluginDirsInclude(existing, modDirs) {
		return false
	}
	sl, _ := existing["statusLine"].(map[string]any)
	slc, _ := sl["command"].(string)
	if modsSupported {
		return !isManagedStatusLine(slc)
	}
	if !isManagedStatusLine(slc) {
		return false
	}
	exe, _ := splitFirstToken(slc)
	return exe == wantExe
}

//go:embed pi-status-extension.ts
var piStatusExtensionTemplate string

//go:embed pi-tools-extension.ts
var piToolsExtensionTemplate string

//go:embed pi-tools-core-extension.ts
var piToolsCoreExtensionTemplate string

//go:embed pi-ask-extension.ts
var piAskExtensionTemplate string

//go:embed pi-ask-core-extension.ts
var piAskCoreExtensionTemplate string

//go:embed pi-prose-core-extension.ts
var piProseCoreExtensionTemplate string

//go:embed pi-simplify-gate-extension.ts
var piSimplifyGateExtensionTemplate string

//go:embed pi-simplify-gate-core-extension.ts
var piSimplifyGateCoreExtensionTemplate string

//go:embed pi-guard-extension.ts
var piGuardExtensionTemplate string

//go:embed pi-sessiontab-extension.ts
var piSessionTabExtensionTemplate string

//go:embed pi-sessiontab-core-extension.ts
var piSessionTabCoreExtensionTemplate string

//go:embed pi-mention-extension.ts
var piMentionExtensionTemplate string

//go:embed pi-control-extension.ts
var piControlExtensionTemplate string

//go:embed pi-control-core-extension.ts
var piControlCoreExtensionTemplate string

//go:embed pi-cache-extension.ts
var piCacheExtensionTemplate string

//go:embed arc-theme.json
var arcThemeTemplate string

//go:embed pi-judge-extension.ts
var piJudgeExtensionTemplate string

//go:embed pi-arc-dev-skill.md
var piArcDevSkill string

//go:embed pi-arc-review-prompt.md
var piArcReviewPrompt string

// piLookPath is a var so tests can simulate a machine with or without pi installed.
var piLookPath = exec.LookPath

// jsonString marshals s as a JSON string literal (escapes backslashes/quotes) for substitution
// into the plugin's WSH constant.
func jsonString(s string) string {
	b, err := json.Marshal(s)
	if err != nil {
		return `""`
	}
	return string(b)
}

// removeStaleOpencodePlugin deletes the opencode status plugin an older Arc installed. opencode
// auto-loads every file in its plugin dir, and that plugin shells out to agent-hook flags that no
// longer exist. An absent file is a no-op.
func removeStaleOpencodePlugin(home string) error {
	path := filepath.Join(home, ".config", "opencode", "plugins", "waveterm-status.js")
	if err := os.Remove(path); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("removing stale %s: %w", path, err)
	}
	fmt.Printf("removed stale opencode status plugin %s\n", path)
	return nil
}

// installPiStatusExtension writes the Wave status extension into pi's global extension directory
// (~/.pi/agent/extensions/), where pi auto-loads every file. No-op when pi is not installed.
// Idempotent: rewrites only when the installed copy differs (the wsh path changes when the app
// install moves), so re-running on every launch self-heals without churn. The complete quoted
// "__WSH_PATH__" placeholder is replaced with a JSON string literal of the current wsh executable path.
func installPiStatusExtension(home, wshExe string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	want := strings.ReplaceAll(piStatusExtensionTemplate, `"__WSH_PATH__"`, jsonString(wshExe))
	dir := filepath.Join(home, ".pi", "agent", "extensions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating %s: %w", dir, err)
	}
	path := filepath.Join(dir, "waveterm-status.ts")
	if cur, err := os.ReadFile(path); err == nil && string(cur) == want {
		return nil
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(want), 0o644); err != nil {
		return fmt.Errorf("writing %s: %w", tmp, err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return fmt.Errorf("replacing %s: %w", path, err)
	}
	fmt.Printf("installed pi status extension into %s\n", path)
	return nil
}

// installPiToolsExtension writes the Wave tools + steering extension pair into pi's global
// extension directory, where pi auto-loads every file. Same contract as
// installPiStatusExtension: __WSH_PATH__ is replaced with the absolute wsh exe path.
func installPiToolsExtension(home, wshExe string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	dir := filepath.Join(home, ".pi", "agent", "extensions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating pi extensions dir: %w", err)
	}
	tools := strings.ReplaceAll(piToolsExtensionTemplate, `"__WSH_PATH__"`, jsonString(wshExe))
	if err := os.WriteFile(filepath.Join(dir, "waveterm-tools.ts"), []byte(tools), 0o644); err != nil {
		return fmt.Errorf("writing waveterm-tools.ts: %w", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "waveterm-tools-core.ts"), []byte(piToolsCoreExtensionTemplate), 0o644); err != nil {
		return fmt.Errorf("writing waveterm-tools-core.ts: %w", err)
	}
	return nil
}

// installPiAskExtension writes the Wave ask-bridge extension pair into pi's global extension
// directory, where pi auto-loads every file. Same contract as installPiToolsExtension:
// __WSH_PATH__ is replaced with the absolute wsh exe path on the tool file; the core module
// has no placeholder.
func installPiAskExtension(home, wshExe string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	dir := filepath.Join(home, ".pi", "agent", "extensions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating pi extensions dir: %w", err)
	}
	tool := strings.ReplaceAll(piAskExtensionTemplate, `"__WSH_PATH__"`, jsonString(wshExe))
	if err := os.WriteFile(filepath.Join(dir, "waveterm-ask.ts"), []byte(tool), 0o644); err != nil {
		return fmt.Errorf("writing waveterm-ask.ts: %w", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "waveterm-ask-core.ts"), []byte(piAskCoreExtensionTemplate), 0o644); err != nil {
		return fmt.Errorf("writing waveterm-ask-core.ts: %w", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "waveterm-prose-core.ts"), []byte(piProseCoreExtensionTemplate), 0o644); err != nil {
		return fmt.Errorf("writing waveterm-prose-core.ts: %w", err)
	}
	return nil
}

// installPiSimplifyGateExtension writes the pi-simplify commit gate pair into pi's global extension
// directory, where pi auto-loads every file. Unlike the status/tools/ask pairs these templates carry
// no __WSH_PATH__ placeholder (the gate shells out to git itself), so the authored bytes embed
// verbatim. Same contract as installPiStatusExtension: skips when pi is absent, rewrites only the
// files that changed so a no-op reinstall preserves mtime.
func installPiSimplifyGateExtension(home string) error {
	return installPiVerbatimExtension(home,
		[2]string{"waveterm-simplify-gate.ts", piSimplifyGateExtensionTemplate},
		[2]string{"waveterm-simplify-gate-core.ts", piSimplifyGateCoreExtensionTemplate},
	)
}

// installPiVerbatimExtension writes each {name, content} file into pi's global extension directory.
// No-op when pi is absent; a file already holding its content is left alone, so its mtime survives.
func installPiVerbatimExtension(home string, files ...[2]string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	dir := filepath.Join(home, ".pi", "agent", "extensions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating pi extensions dir: %w", err)
	}
	for _, file := range files {
		path := filepath.Join(dir, file[0])
		if cur, err := os.ReadFile(path); err == nil && string(cur) == file[1] {
			continue
		}
		tmp := path + ".tmp"
		if err := os.WriteFile(tmp, []byte(file[1]), 0o644); err != nil {
			return fmt.Errorf("writing %s: %w", tmp, err)
		}
		if err := os.Rename(tmp, path); err != nil {
			return fmt.Errorf("replacing %s: %w", path, err)
		}
	}
	return nil
}

// installPiSessionTabExtension writes the Session tab snapshot pair into pi's global extension
// directory, where pi auto-loads every file. __WSH_PATH__ is replaced with the absolute wsh exe path
// on the extension file; the core module has no placeholder. Skips when pi is absent and rewrites
// only a file that changed, so a no-op reinstall preserves mtime.
func installPiSessionTabExtension(home, wshExe string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	dir := filepath.Join(home, ".pi", "agent", "extensions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating pi extensions dir: %w", err)
	}
	files := []struct{ name, want string }{
		{"waveterm-sessiontab.ts", strings.ReplaceAll(piSessionTabExtensionTemplate, `"__WSH_PATH__"`, jsonString(wshExe))},
		{"waveterm-sessiontab-core.ts", piSessionTabCoreExtensionTemplate},
	}
	for _, f := range files {
		path := filepath.Join(dir, f.name)
		if cur, err := os.ReadFile(path); err == nil && string(cur) == f.want {
			continue
		}
		tmp := path + ".tmp"
		if err := os.WriteFile(tmp, []byte(f.want), 0o644); err != nil {
			return fmt.Errorf("writing %s: %w", tmp, err)
		}
		if err := os.Rename(tmp, path); err != nil {
			return fmt.Errorf("replacing %s: %w", path, err)
		}
	}
	return nil
}

// a pi extension's import of an arc mod core, as written in the repo, and as installed beside it
func piCoreRepoImport(core string) string      { return `"../../claude/arc-mod/hooks/` + core + `"` }
func piCoreInstalledImport(core string) string { return `"./` + core + `"` }

// installPiCoreFolder writes a pi extension that imports an arc mod core into its own folder under pi's extensions
// directory: index.ts, with that import pointed beside it and the wsh path substituted, and the arc mod's embedded
// <core>.ts, so both harnesses run one core. A folder because pi loads only a folder's index.ts, while a loose file
// without a default export (the cores have none) is a load error. Same contract as installPiStatusExtension
// otherwise.
func installPiCoreFolder(home, wshExe, folder, template, core string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	body, err := claudeModFS.ReadFile("claude-mod/hooks/" + core + ".ts")
	if err != nil {
		return fmt.Errorf("reading the embedded %s: %w", core, err)
	}
	repoImport := piCoreRepoImport(core)
	if !strings.Contains(template, repoImport) {
		return fmt.Errorf("pi extension %s no longer imports %s; update its install", folder, repoImport)
	}
	index := strings.ReplaceAll(template, repoImport, piCoreInstalledImport(core))
	index = strings.ReplaceAll(index, `"__WSH_PATH__"`, jsonString(wshExe))
	dir := filepath.Join(home, ".pi", "agent", "extensions", folder)
	// the core first, so pi never loads an index.ts whose import is missing
	if err := writeFileIfChanged(filepath.Join(dir, core+".ts"), string(body)); err != nil {
		return err
	}
	return writeFileIfChanged(filepath.Join(dir, "index.ts"), index)
}

// installPiMentionExtension writes the @@ agent tag extension beside the arc mod's mention core.
func installPiMentionExtension(home, wshExe string) error {
	return installPiCoreFolder(home, wshExe, "waveterm-mention", piMentionExtensionTemplate, "mention-core")
}

// installPiJudgeExtension writes pi's /judge beside the arc mod's judge core.
func installPiJudgeExtension(home, wshExe string) error {
	return installPiCoreFolder(home, wshExe, "waveterm-judge", piJudgeExtensionTemplate, "judge-core")
}

// installPiCacheExtension writes the cache-miss notice beside the arc mod's cache core.
func installPiCacheExtension(home, wshExe string) error {
	return installPiCoreFolder(home, wshExe, "waveterm-cache", piCacheExtensionTemplate, "cache-core")
}

// installPiGuardExtension writes the guard that refuses stopping Arc by image name beside the arc mod's guard core,
// then removes the flat waveterm-guard*.ts an older Arc installed, which pi would load as a second guard.
func installPiGuardExtension(home, wshExe string) error {
	if err := installPiCoreFolder(home, wshExe, "waveterm-guard", piGuardExtensionTemplate, "guard-core"); err != nil {
		return err
	}
	return removeStalePiExtensions(home, "waveterm-guard.ts", "waveterm-guard-core.ts")
}

// installPiControlExtension writes the cockpit control-stream extension pair into pi's global extension directory,
// where pi auto-loads every file. Same contract as installPiToolsExtension, whose core module it imports.
func installPiControlExtension(home, wshExe string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	dir := filepath.Join(home, ".pi", "agent", "extensions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating pi extensions dir: %w", err)
	}
	control := strings.ReplaceAll(piControlExtensionTemplate, `"__WSH_PATH__"`, jsonString(wshExe))
	if err := writeFileIfChanged(filepath.Join(dir, "waveterm-control.ts"), control); err != nil {
		return fmt.Errorf("writing waveterm-control.ts: %w", err)
	}
	if err := writeFileIfChanged(filepath.Join(dir, "waveterm-control-core.ts"), piControlCoreExtensionTemplate); err != nil {
		return fmt.Errorf("writing waveterm-control-core.ts: %w", err)
	}
	return nil
}

// removeStalePiMemoryExtension deletes the waveterm-memory.ts an older Arc installed. pi auto-loads
// every file in its extensions dir, so leaving it there keeps registering tools that shell out to a
// `wsh memory` subcommand that no longer exists. Absent file, or pi not installed, is a no-op.
func removeStalePiMemoryExtension(home string) error {
	return removeStalePiExtensions(home, "waveterm-memory.ts")
}

// removeStalePiExtensions deletes the named files an older Arc left in pi's extensions dir. An absent file, or pi
// not installed, is a no-op.
func removeStalePiExtensions(home string, names ...string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to clean up
	}
	for _, name := range names {
		path := filepath.Join(home, ".pi", "agent", "extensions", name)
		if err := os.Remove(path); err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return fmt.Errorf("removing stale %s: %w", path, err)
		}
		fmt.Printf("removed stale pi extension %s\n", path)
	}
	return nil
}

// installPiTheme writes the arc theme into pi's global theme directory (~/.pi/agent/themes/), where
// pi hot-reloads custom theme files. No-op when pi is not installed. Idempotent: rewrites only when
// the installed copy differs (self-heals if the user edits it away; their edits to a present file
// are respected because the rewrite compares against the authored template).
func installPiTheme(home string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	dir := filepath.Join(home, ".pi", "agent", "themes")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating %s: %w", dir, err)
	}
	path := filepath.Join(dir, "arc.json")
	if cur, err := os.ReadFile(path); err == nil && string(cur) == arcThemeTemplate {
		return nil
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(arcThemeTemplate), 0o644); err != nil {
		return fmt.Errorf("writing %s: %w", tmp, err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return fmt.Errorf("replacing %s: %w", path, err)
	}
	fmt.Printf("installed pi arc theme into %s\n", path)
	return nil
}

// installPiSkillAndPrompt writes pi/'s arc-dev skill and arc-review prompt into the folders pi
// auto-loads loose skills and prompts from. No-op when pi is absent; an unchanged file is left alone.
func installPiSkillAndPrompt(home string) error {
	if _, err := piLookPath("pi"); err != nil {
		return nil // pi not installed; nothing to hook
	}
	agentDir := filepath.Join(home, ".pi", "agent")
	if err := writeFileIfChanged(filepath.Join(agentDir, "skills", "arc-dev", "SKILL.md"), piArcDevSkill); err != nil {
		return err
	}
	return writeFileIfChanged(filepath.Join(agentDir, "prompts", "arc-review.md"), piArcReviewPrompt)
}

// retiredArcPackageEntry is the settings.packages entry an older Arc added. It named the repo root,
// so pi loaded a clone of Arc's skills frozen at `pi install` time and never the pi/ package, whose
// extensions, theme, skill and prompt install-agent-hooks now writes as loose files.
const retiredArcPackageEntry = "git:github.com/kaeltran16/waveterm"

// mergePiSettingsDefaults writes the arc theme only when the key is absent, and drops
// retiredArcPackageEntry from packages. provider/model/thinking defaults are deliberately not written
// (arc defines no canonical values; pi's built-ins apply on fresh installs). Never clobbers existing
// values. Returns what was installed and what was skipped for the idempotent report.
func mergePiSettingsDefaults(home string) (installed []string, skipped []string, err error) {
	path := filepath.Join(home, ".pi", "agent", "settings.json")
	settings, err := claudemod.ReadSettings(path)
	if err != nil {
		return nil, nil, err
	}
	if _, ok := settings["theme"]; !ok {
		settings["theme"] = "arc"
		installed = append(installed, "theme")
	} else {
		skipped = append(skipped, "theme")
	}
	if pkgs, _ := settings["packages"].([]any); containsString(pkgs, retiredArcPackageEntry) {
		var kept []any
		for _, p := range pkgs {
			if s, ok := p.(string); !ok || s != retiredArcPackageEntry {
				kept = append(kept, p)
			}
		}
		if len(kept) == 0 {
			delete(settings, "packages")
		} else {
			settings["packages"] = kept
		}
		fmt.Printf("removed %s from pi packages in %s\n", retiredArcPackageEntry, path)
	}
	out, merr := json.MarshalIndent(settings, "", "  ")
	if merr != nil {
		return nil, nil, fmt.Errorf("encoding settings: %w", merr)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, nil, fmt.Errorf("creating %s: %w", filepath.Dir(path), err)
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, append(out, '\n'), 0o644); err != nil {
		return nil, nil, fmt.Errorf("writing %s: %w", tmp, err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return nil, nil, fmt.Errorf("replacing %s: %w", path, err)
	}
	return installed, skipped, nil
}

func containsString(items []any, want string) bool {
	for _, it := range items {
		if s, ok := it.(string); ok && s == want {
			return true
		}
	}
	return false
}

// installPiKeybindings writes a minimal arc-aligned keybindings.json only when no user file exists.
// User bindings always win; the four entries mirror the known-good pi 0.84.1 ids (editor history +
// alt-screen navigation). A model-picker binding is deferred until pi's binding id is confirmed.
func installPiKeybindings(home string) (bool, error) {
	path := filepath.Join(home, ".pi", "agent", "keybindings.json")
	if _, err := os.Stat(path); err == nil {
		return false, nil // user file exists; never merge over it
	}
	content := `{
  "tui.editor.historyPrevious": "up",
  "tui.editor.historyNext": "down",
  "tui.altScreen.top": "ctrl+home",
  "tui.altScreen.bottom": "ctrl+end"
}
`
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return false, fmt.Errorf("creating %s: %w", filepath.Dir(path), err)
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(content), 0o644); err != nil {
		return false, fmt.Errorf("writing %s: %w", tmp, err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return false, fmt.Errorf("replacing %s: %w", path, err)
	}
	fmt.Printf("installed pi arc keybindings into %s\n", path)
	return true, nil
}

var installAgentHooksCmd = &cobra.Command{
	Use:                   "install-agent-hooks",
	Short:                 "install Arc's Claude Code hooks into ~/.claude/settings.json (idempotent)",
	Args:                  cobra.NoArgs,
	RunE:                  installAgentHooksRun,
	Hidden:                true,
	DisableFlagsInUseLine: true,
}

func init() {
	rootCmd.AddCommand(installAgentHooksCmd)
}

func installAgentHooksRun(cmd *cobra.Command, args []string) error {
	home, err := os.UserHomeDir()
	if err != nil {
		return fmt.Errorf("resolving home dir: %w", err)
	}
	dir := filepath.Join(home, ".claude")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating %s: %w", dir, err)
	}
	path := filepath.Join(dir, "settings.json")

	exe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("resolving wsh path: %w", err)
	}
	wsh := resolveHookWsh(exe, home)
	modDirs := claudeModDirs(home)
	// the files land before settings name their folders, so no claude launch loads a missing mod
	if err := installClaudeMod(home, wsh); err != nil {
		return err
	}

	// a settings.json that cannot be read or parsed fails the install, but only once the other agents'
	// integrations, which do not depend on it, have landed
	claudeErr := installClaudeSettings(path, wsh, modDirs)
	if claudeErr != nil {
		fmt.Fprintf(os.Stderr, "skipping Claude settings: %v\n", claudeErr)
	} else {
		removeRetiredClaudeMods(home)
	}
	if err := installPiStatusExtension(home, wsh); err != nil {
		return err
	}
	if err := installPiToolsExtension(home, wsh); err != nil {
		return err
	}
	if err := installPiAskExtension(home, wsh); err != nil {
		return err
	}
	if err := installPiSimplifyGateExtension(home); err != nil {
		return err
	}
	if err := installPiGuardExtension(home, wsh); err != nil {
		return err
	}
	if err := installPiSessionTabExtension(home, wsh); err != nil {
		return err
	}
	if err := installPiMentionExtension(home, wsh); err != nil {
		return err
	}
	if err := installPiControlExtension(home, wsh); err != nil {
		return err
	}
	if err := removeStalePiMemoryExtension(home); err != nil {
		return err
	}
	if err := installPiTheme(home); err != nil {
		return err
	}
	if err := installPiSkillAndPrompt(home); err != nil {
		return err
	}
	if err := installPiJudgeExtension(home, wsh); err != nil {
		return err
	}
	if err := installPiCacheExtension(home, wsh); err != nil {
		return err
	}
	// settings defaults + keybindings are pi config; skip entirely when pi is absent (the extension
	// and theme installers above self-gate the same way)
	if _, perr := piLookPath("pi"); perr == nil {
		installed, skipped, err := mergePiSettingsDefaults(home)
		if err != nil {
			return err
		}
		kbInstalled, err := installPiKeybindings(home)
		if err != nil {
			return err
		}
		fmt.Printf("pi settings: installed %v, skipped %v\n", installed, skipped)
		if kbInstalled {
			fmt.Println("pi keybindings: installed (no existing file)")
		} else {
			fmt.Println("pi keybindings: skipped (user file present)")
		}
	}
	// a leftover that could not be deleted must not cost the integrations above
	if err := removeStaleOpencodePlugin(home); err != nil {
		fmt.Fprintf(os.Stderr, "skipping opencode plugin cleanup: %v\n", err)
	}
	return claudeErr
}

// installClaudeSettings merges Arc's hooks, status line and mod folders into Claude's settings.json at path,
// leaving a healthy one alone.
func installClaudeSettings(path, wsh string, modDirs []string) error {
	// probe first: claude --version can take seconds, and settings read before it would be written back
	// over anything saved meanwhile
	modsSupported := claudeSupportsMods()
	existing, err := claudemod.ReadSettings(path)
	if err != nil {
		return err
	}
	if configIsHealthy(existing, wsh, modDirs, modsSupported) {
		fmt.Printf("Arc agent hooks already installed in %s (skipping)\n", path)
		return nil
	}
	merged := mergeAgentHooks(existing, wsh)
	if modsSupported {
		merged = unwrapStatusLine(merged)
	} else {
		merged = mergeStatusLine(merged, wsh)
	}
	merged = mergeClaudePluginDirs(merged, modDirs...)
	out, err := json.MarshalIndent(merged, "", "  ")
	if err != nil {
		return fmt.Errorf("encoding settings: %w", err)
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, append(out, '\n'), 0o644); err != nil {
		return fmt.Errorf("writing %s: %w", tmp, err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return fmt.Errorf("replacing %s: %w", path, err)
	}
	fmt.Printf("installed Arc agent hooks into %s\n", path)
	return nil
}
