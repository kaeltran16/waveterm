# Land the pi cache-miss notice, and ship every arc-mod core to pi one way

**Effort:** effort:86f738d2-90f2-4a8a-826d-f6e2cc7254a2
**Verify:** `node scripts/verify.mjs ./cmd/wsh/...`

Two chunks of the initiative "pi integration parity with Claude Code". Before any call, read the kickoff file
`C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\86f738d2-90f2-4a8a-826d-f6e2cc7254a2-kickoff.md` and weigh
every decision against its done line, its non-goals and its failure criteria (a Claude session must behave
exactly as before). Make the design calls yourself and record them in your report.

### Task 1: bring the pi cache-miss notice onto main
**Depends on:** none
**Chunk:** Decide: pi cache-miss band, or not applicable to pi providers
**Files:** `pi/extensions/waveterm-cache.ts`, `pi/extensions/waveterm-cache.test.ts`, `claude/arc-mod/hooks/cache-core.ts`, `claude/arc-mod/hooks/cache-core.test.ts`, `cmd/wsh/cmd/claude-mod/hooks/cache-core.ts`, `cmd/wsh/cmd/pi-cache-extension.ts`, `Taskfile.yml`, `cmd/wsh/cmd/wshcmd-installhooks.go`, `cmd/wsh/cmd/wshcmd-installhooks_test.go`, `cmd/wsh/cmd/piartifact_test.go`, `pi/package.json`

The pi cache-miss notice is built and reviewed: commit `640079044` on branch `conductor/pi-cache-notice` (its
plan is `cb6510202`, the parent; that plan is not brought over, since a shipped plan is deleted). Its run was held
at landing: it renamed main's mention installer to
`installPiCoreExtensions`, while main meanwhile gained `installPiCoreFolder(home, wshExe, folder, template, core)`
in `cmd/wsh/cmd/wshcmd-installhooks.go`, shared by the mention and /judge extensions.

Bring `640079044` onto this tree, and resolve it onto
main's shape: the cache extension installs with one more `installPiCoreFolder` call
(`waveterm-cache`, its template, `cache-core`) and its test joins main's existing table of core-folder installs;
drop the branch's `installPiCoreExtensions` rename. Keep everything else the commit decided (the adapter into
`cacheMissNotice`, the optional default cache window, the widget, the `wsh notify` call). Check its additions to
`Taskfile.yml` sync:piartifacts and `piartifact_test.go` sit beside main's entries rather than replacing them.

Acceptance:
- `npx vitest run pi/extensions/waveterm-cache.test.ts claude/arc-mod/hooks/cache-core.test.ts` passes.
- `go test ./cmd/wsh/cmd -run 'Install|PiArtifact'` passes, and the install test lists `waveterm-cache` beside
  `waveterm-mention` and `waveterm-judge`.
- `task sync:claudemod` leaves no diff and `task check:claudemod` passes (the Claude band is unchanged).

### Task 2: the guard ships to pi the way every other arc-mod core does
**Chunk:** Unify how pi gets an arc-mod core: the guard ships flat files (Taskfile sed import rewrite + appended no-op default export in sync:piartifacts), the mention extension ships a folder (index.ts + mention-core.ts, import rewritten in Go from claudeModFS). Pick one pattern for both.
**Files:** `pi/extensions/waveterm-guard.ts`, `pi/extensions/waveterm-guard.test.ts`, `cmd/wsh/cmd/pi-guard-extension.ts`, `cmd/wsh/cmd/pi-guard-core-extension.ts`, `Taskfile.yml`, `cmd/wsh/cmd/wshcmd-installhooks.go`, `cmd/wsh/cmd/wshcmd-installhooks_test.go`, `cmd/wsh/cmd/piartifact_test.go`

Main ships an arc-mod core to pi two ways. The mention, /judge and (after Task 1) cache extensions use one: the
extension imports the core by its repo path, `installPiCoreFolder` writes it as `<folder>/index.ts` beside the
core read from the claude-mod embed, rewriting the import on install. The guard uses another: `sync:piartifacts`
rewrites its import with sed and appends a no-op default export to a copied core, and `installPiVerbatimExtension`
writes flat `waveterm-guard*.ts` files.

Move the guard onto the folder pattern: `waveterm-guard` installed by `installPiCoreFolder` beside `guard-core`,
its extension importing the core by repo path; delete the sed rewrite, the copied core
(`cmd/wsh/cmd/pi-guard-core-extension.ts`) and its no-op export. `wsh install-agent-hooks` must also remove the
flat `waveterm-guard.ts` and `waveterm-guard-core.ts` an earlier install left in pi's extensions directory, or pi
loads the guard twice. If `installPiVerbatimExtension` then has only the simplify gate left, leave it.

How the guard fits the shared install and its tests:
- `installPiGuardExtension` becomes `(home, wshExe string) error`, a wrapper over
  `installPiCoreFolder(home, wshExe, "waveterm-guard", piGuardExtensionTemplate, "guard-core")`, like the mention
  and judge installers; `installAgentHooksRun` passes it `wsh`. The guard has no wsh path, so the `__WSH_PATH__`
  substitution is a no-op for it. Update the extension's header comment, which still describes the sed rewrite.
- `TestInstallPiCoreFolderExtensions` (`wshcmd-installhooks_test.go`, near line 1445): its `call` column becomes
  optional, an empty value skipping the `<call>(pi, "<wsh path>")` assert, since the guard registers its handler
  inline in its default export. The guard row is `{"waveterm-guard", "guard-core", "", installPiGuardExtension}`;
  the core-equals-arc-mod and repo-import asserts apply to it unchanged.
- `TestPiExtensionTemplatesExportAFactory`: the `waveterm-guard.ts` / `waveterm-guard-core.ts` entries become one
  `waveterm-guard/index.ts` entry; `guard-core` drops out (a folder's core needs no default export).
- `TestInstallPiVerbatimExtensions_writeEveryFile` (near line 425): shrinks to the simplify gate only.

Acceptance:
- The guard's existing table test still passes; a kill by image name is refused and a kill by pid passes.
- The install test shows `waveterm-guard` in the core-folder table and that a stale flat `waveterm-guard.ts` /
  `waveterm-guard-core.ts` is removed on install.
- Seen in a live pi, without touching the user's `~/.pi`: build the folder with `installPiCoreFolder` into a temp
  home (a throwaway Go test or `go run` against that home), then run
  `WAVETERM_BLOCKID=guard-probe pi --no-extensions -e <temp home>/.pi/agent/extensions/waveterm-guard/index.ts --no-session -p "run: taskkill /im wavesrv-guard-probe.exe"`.
  `WAVETERM_BLOCKID` is needed because the guard refuses nothing outside an Arc block; keeping the default agent
  dir keeps auth, and `--no-extensions -e` keeps the user's installed extensions out. `wavesrv-guard-probe.exe`
  is a name no process has and still matches the guard's image rule; never use a real Arc image name. Show the
  refusal in your report.
