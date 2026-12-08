# Conductor report: six questions in place of the report link

When an autonomous initiative finishes, the Conductor tab and the Initiative tab today show ReportCard: the
summary line and "Open the full report". This replaces it, for an initiative that filed report data, with an
interactive report: a header (title, done/review badge, summary as headline, finish time and duration, a
`report.md` link), one card of six fixed questions (Did it do what I asked? / What landed? / What did it decide
alone? / What could break? / What did it take? / What's left?), each a row with a short answer and a sub-line that
opens in place to its supporting lines, and a footer with the landing (Merge and Open the diff on a branch,
"landed on main" and Open the diff on main). The conductor files structured data with `wsh effort finish`; the
change map under What could break? is computed by the backend from git. An initiative finished before this keeps
today's ReportCard unchanged.

**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs conductor-report conductor-tab conductor-pane auto-hub`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\conductor-report

## Decisions beyond the design

- **The data lives on `EffortAutonomy.ReportData` (`reportdata`).** `Autonomy.Report` is already the markdown
  path, and the autonomy record already rides the effort cache's Clone, the vault merge and `EffortSummary`, so a
  field there needs no new storage. Its presence is the switch: with it the report renders, without it ReportCard
  does (the fallback, item 4 of the goal).
- **Filed with `wsh effort finish --data <file.json>`.** The flag is required by wsh, so a conductor always files
  it, and optional on the server, so an older wsh's finish still lands (and falls back to ReportCard). The JSON
  comes from a model: the server validates every field (limits in Task 2) and refuses unknown fields at wsh.
- **Refs are a fixed grammar**, checked by the server and parsed by the model: `#n` (a chunk, 1-based, as
  `wsh effort show` numbers them), `run:<id>`, or a commit sha of 7 to 40 hex digits. `#n` opens the Initiative
  tab on that chunk (the Conductor tab's existing `onChunk`), `run:<id>` goes through `openWorkRef`, a commit
  opens the Diff surface on that commit against its first parent. The prototype's time and "report" tags are
  illustrative and not part of the grammar.
- **Finish time is `ReportData.Ts`, stamped by the server at finish**; the duration is `Ts − HandoffTs`.
- **Cost is filed, never measured here:** `spend` (`usd`, optional `budget`) and per-chunk `usd` on the chunk
  names; outside jobs are a filed count (`jobs`). Per-chunk work time comes from each chunk's work span (the
  overview's `workSpan`). The Hub band's usage fetch is not pulled in: one more source of the same number, for a
  figure the conductor already reports.
- **The six rows' text is computed by rule, not filed as prose** (the boards' wording is sample data). Each rule:
  - *Did it do what I asked?* "Yes" (finish requires the done line met); sub "`n` of `n` done clauses", plus
    " · `k` reading(s)" when any; one line per clause, amber when it has a `reading` ("text: read as reading").
  - *What landed?* "`d` of `t` chunks"; sub: the metrics' deltas ("Final −20% · vitest −20%") when filed, else
    "`r` runs, `w` workers · `c` commits" (commits from the change map; left off while it loads or failed). Lines:
    one per metric ("Full Final 5,610 → 4,505 s", its refs), then one per done chunk: its filed name (else its
    label) and "(run `id8`)" or "(worker `id8`)" from its newest work ref, with the chunk's filed refs.
  - *What did it decide alone?* "`n` calls" (none: "None"); sub: the first two calls' texts joined with ", ";
    lines "text: why" with refs.
  - *What could break?* "`m` of `m` guarded" green when every guard is `ok`, else "`k` of `m` caught" amber; sub
    "`files` files · net ±`n` lines". This departs from the HG board's "1 cut reverted" / "180 files · 4 outside
    tests": those are free text the conductor wrote, and a computed count stays true for every initiative.
  - *What did it take?* with spend: "$177.47", sub "of $200 · `duration` · `j` jobs" (each part only when known);
    without: the duration, sub "`r` runs, `w` workers" plus " · `j` jobs" when filed. Lines: per chunk with work,
    "name $x" when its `usd` is filed else "name `duration`" from its work span, three to a line, largest first.
  - *What's left?* "`n` follow-up(s)" counting deferred chunks and `left` notes (none: "Nothing", green); sub: the
    first note's text, else "deferred, out of scope"; lines: each deferred chunk (name, `#n`), then each note,
    amber when its `warn` is set (the board's tauri:build note).
- **Top subfolders are each file's directory below its group, cut to three segments**, so Main's "wshrpc 3" reads
  "wshrpc/wshserver 2 · wshrpc 1" when the files sit at both depths, and Main's "(removed)" tag is not drawn (no
  per-file status in the map): one rule that names `app/view/agents` under `frontend/` cannot also fold
  `wshrpc/wshserver` into `wshrpc`.
- **The change map is a new RPC, `effortchangemap`, computed on each open and never stored** (measure before
  caching). Ranges: a branch in review is `<local base>...<branch>` (merge-base form), the local base branch
  `orchestrate.initiativeBase` resolves (not `gitinfo.DefaultBranch`, which can return a stale `origin/main`); a
  branch already merged is its `Autonomy.Merge.Commit` against its first parent; a main landing is the commits the
  initiative's runs recorded: a run's `Land.Commit` when it landed through a land, else a dag lead's lane merges
  (the set `jarvis.laneMergeCommits` builds), else a quick run's own `BaseCommit..EndCommit` (it commits straight
  into the tree, and Arc starts nothing beside it); each commit measured against its first parent and summed per
  file. Paths are
  repo-relative, read at the repo root. Grouping: by top-level folder (`frontend/`, `pkg/`; top-level files are
  `(root)`), most files first; a file is a test when it ends `_test.go`, `.test.ts`, `.test.tsx` or `.test.mjs`, or
  lies under `scripts/cdp/`; a group's top subfolders are each file's directory below the group cut to at most
  three segments (a file directly in the group counts under its own name), most files first, at most 5 then
  "+ n more". The spec says top-level folder, so the prototype's merged "pkg/, cmd/" row is not reproduced.
- **Open the diff opens the Diff surface on the map's own range** as a project-origin compare scope
  (`{base, head, form}` from the RPC). For a main landing that is the span from the first counted commit's parent
  to the newest, which can include other sessions' commits that the map does not count. **Diff of these** opens
  the same scope on the group's most-changed file: the Diff surface has no file-set filter, and adding one is
  outside this goal.
- **On the Conductor tab the report is the whole tab body** with its landing footer pinned at the tab's bottom,
  as both boards draw it (no state line, Where it stands, cards or feed under it once finished). On the Initiative
  tab it takes ReportCard's slot above the chunks. The review wait card stays in the overview model (it feeds
  `useWaitCardCount`, the Conductor tab's dot and the strip's count, which should still say Merge waits); the views
  skip drawing it while the report shows, so Merge appears once in the pane. The Hub band keeps its own Merge.
- **Merge is one shared call:** `frontend/app/view/jarvis/effortmerge.ts` holds the `EffortMergeCommand` call with
  the land timeout and the landed/held notice text, today built twice (the Hub band inline, and the Brief queue's
  `merge-initiative` action through `briefsurface.tsx`'s `effortMerge` dep). The band, the queue's dep and the
  report footer all use it. A held merge stays in review: the footer keeps Merge (a retry) and shows the hold's
  reason in its landing line. A landed merge reads "merged `branch` → main" with the landed check and no Merge.
- **Interaction:** every question row starts closed, one open at a time; one change-map folder picked at a time,
  the others dimmed in the bar. The change map shows a loading line while the RPC runs and its error (never an
  empty map) when it fails; a failed refetch keeps a cached map, as `effortDetailAtom` does. The map reloads when
  the initiative's autonomy state or `merge.commit` changes, so a Merge from the footer re-reads the merged range
  instead of the deleted branch.
- **The header's `report.md` link** opens the markdown as a File tab through the same `openFile` ReportCard uses.
- **Colors** come from existing tokens: the six area colors are `graphlane-1, -6, -4, -3, -2` and `ink-mid` (the
  prototype's hexes are exactly those), tests the same color at 35% opacity, +/− the `diff-added`/`diff-removed`
  tokens. No new tokens.

### Task 1: Report data and change-map types
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `pkg/effortstore/effortstore_test.go`, `pkg/wshrpc/wshrpctypes_effort.go`, `pkg/wshrpc/wshserver/wshserver_effortchangemap.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`

The interface the other tasks build on. Adds the report types and `EffortAutonomy.ReportData`, deep-copied by
`Clone`; `CommandEffortAutoData.ReportData` for finish; the change-map types and `EffortChangeMapCommand` on
`EffortCommands`, with a server method in its own file that returns a "not built yet" error (Task 3 replaces
it). Runs `task generate`.

**Interfaces:**
```go
// pkg/waveobj
type EffortReport struct {
	Ts      int64                `json:"ts"` // stamped by the server at finish
	Done    []EffortReportClause `json:"done"`
	Calls   []EffortReportCall   `json:"calls,omitempty"`
	Guards  []EffortReportGuard  `json:"guards,omitempty"`
	Metrics []EffortReportMetric `json:"metrics,omitempty"`
	Spend   *EffortReportSpend   `json:"spend,omitempty"`
	Jobs    int                  `json:"jobs,omitempty"` // jobs run outside Arc's runs and workers
	Chunks  []EffortReportChunk  `json:"chunks,omitempty"`
	Left    []EffortReportNote   `json:"left,omitempty"`
}
type EffortReportClause struct { Text string `json:"text"`; Refs []string `json:"refs,omitempty"`; Reading string `json:"reading,omitempty"` }
type EffortReportCall struct { Text string `json:"text"`; Why string `json:"why,omitempty"`; Refs []string `json:"refs,omitempty"` }
type EffortReportGuard struct { Clause string `json:"clause"`; Guard string `json:"guard"`; Status string `json:"status"`; Refs []string `json:"refs,omitempty"` } // status ok | caught
type EffortReportMetric struct { Label string `json:"label"`; Before float64 `json:"before"`; After float64 `json:"after"`; Unit string `json:"unit,omitempty"`; Refs []string `json:"refs,omitempty"` }
type EffortReportSpend struct { USD float64 `json:"usd"`; Budget float64 `json:"budget,omitempty"` }
type EffortReportChunk struct { N int `json:"n"`; Name string `json:"name"`; USD float64 `json:"usd,omitempty"`; Refs []string `json:"refs,omitempty"` } // refs: its commits
type EffortReportNote struct { Text string `json:"text"`; Refs []string `json:"refs,omitempty"`; Warn bool `json:"warn,omitempty"` } // warn: the user must act on it
// EffortAutonomy gains: ReportData *EffortReport `json:"reportdata,omitempty"`

// pkg/wshrpc
// CommandEffortAutoData gains (finish): ReportData *waveobj.EffortReport `json:"reportdata,omitempty"`
EffortChangeMapCommand(ctx context.Context, data CommandEffortChangeMapData) (*EffortChangeMap, error) // wire "effortchangemap"
type CommandEffortChangeMapData struct { EffortOID string `json:"effortoid"` }
type EffortChangeMap struct {
	Cwd     string              `json:"cwd"`  // the repo root; every path is relative to it
	Base    string              `json:"base"` // the range Open the diff opens
	Head    string              `json:"head"`
	Form    string              `json:"form"` // "mergebase" | "tips", the Diff surface's CompareForm
	Commits int                 `json:"commits"`
	Files   int                 `json:"files"`
	Add     int                 `json:"add"`
	Del     int                 `json:"del"`
	Groups  []EffortChangeGroup `json:"groups"`
}
type EffortChangeGroup struct {
	Name  string            `json:"name"` // "frontend/", or "(root)" for top-level files
	Code  int               `json:"code"`
	Test  int               `json:"test"`
	Add   int               `json:"add"`
	Del   int               `json:"del"`
	Top   []EffortChangeSub `json:"top"`   // at most 5, then a "+ n more" entry with Files 0
	Paths []string          `json:"paths"` // most-changed first
}
type EffortChangeSub struct { Name string `json:"name"`; Files int `json:"files"` }
```

**Acceptance:**
- `Clone` of an autonomy record with report data shares no slice or pointer with the original (joins the existing
  `TestAutonomyRoundTripsAndCloneIsDeep`), and the data round-trips through the effort store.
- `task generate` output is committed; `EffortAutoCommand` and `EffortChangeMapCommand` exist on `RpcApi` with
  the types above in `gotypes.d.ts`; `go build ./...` and `task check:ts` pass.

### Task 2: The conductor files its report data at finish
**Depends on:** Task 1 (uses `EffortReport` and `CommandEffortAutoData.ReportData`)
**Files:** `cmd/wsh/cmd/wshcmd-effort.go`, `cmd/wsh/cmd/wshcmd-effort_test.go`, `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`

`wsh effort finish <effort> --report <file> --summary "<line>" --data <file.json>`: wsh reads the JSON into
`EffortReport` (unknown fields refused, with the field named) and sends it; `--data` is required by wsh.
`finishAutonomy` validates it with a pure check beside `checkStanding` in `effortauto` and stores it on
`Autonomy.ReportData` with `Ts` stamped, in the same update that stores the report path and summary. A finish
without report data (an older wsh) still finishes and stores none.

Validation (the input comes from a model): every text trimmed and non-empty, at most 200 characters (the
standing's limit); at least one done clause; at most 20 entries per list and 6 refs per line; guard status is
`ok` or `caught`; metric label non-empty and unit at most 8 characters; spend and chunk `usd` not negative; chunk
`n` within 1..chunk total and unique; every ref matches the grammar (`#n` within range, `run:<id>`, 7 to 40 hex
digits). An error names the field and the entry index.

The skill's "Finishing" section tells the conductor to write the JSON (each field and what it means, the ref
grammar, a short name and the landing commits for each chunk, a guard for each kickoff Failed-if clause, metrics
and spend when it has them, `warn` on a left note the user must act on) and pass `--data`; the markdown report stays the long form. Run `task sync:claudemod` and commit the copy.

**Acceptance:**
- finish with valid data stores it with `Ts` set and moves the initiative to review (branch) or done (main), as
  today; finish without data still does and stores none.
- each invalid input above is refused with an error naming the field, and nothing is stored.
- `effortFinishData` refuses a missing `--data`, an unreadable file and an unknown JSON field.
- the skill copy under `cmd/wsh/cmd/claude-mod` matches `skills/conductor/SKILL.md`.

### Task 3: The change map from git
**Depends on:** Task 1 (implements `EffortChangeMapCommand` and fills `EffortChangeMap`)
**Files:** `pkg/effortreport/changemap.go`, `pkg/effortreport/changemap_test.go`, `pkg/wshrpc/wshserver/wshserver_effortchangemap.go`, `pkg/wshrpc/wshserver/wshserver_effortchangemap_test.go`, `pkg/jarvis/evidence.go`, `pkg/orchestrate/landinitiative.go`

`EffortChangeMapCommand` loads the initiative, resolves its repo root from its project, picks the range as the
header's decision says (branch in review, merged branch, main landing) and returns the map. The grouping (folder,
code/test split, top subfolders, per-group paths most-changed first, totals) is a pure function over per-file
counts in `pkg/effortreport`. Reuse `gitinfo` (`CompareChanges`, `GetCommitsChanges` or its per-commit reads), and
export `jarvis.laneMergeCommits` and `orchestrate.initiativeBase` rather than copying them. The git reads run detached from the 5 s RPC budget with
their own timeout, as `EffortMergeCommand` does; a failed read returns an error naming the range, never an empty
map.

**Acceptance:**
- grouping, table-tested: `frontend/app/x.tsx` and `frontend/app/x.test.tsx` are one `frontend/` group with 1
  code and 1 test; `pkg/a/b_test.go` is a test; `scripts/cdp/s.mjs` is a test; `package.json` is in `(root)`;
  `frontend/app/view/agents/a.tsx` counts under top subfolder `app/view/agents`; a group with 7 subfolders lists
  5 and "+ 2 more"; groups order by file count.
- against a temp repo: a branch in review maps local `main...branch` (a commit on main after the fork is not
  counted, and an `origin/HEAD` left behind local main does not change the result) with `Form` "mergebase"; a
  merged branch maps its merge commit's diff; a main landing counts only the runs' recorded commits (a landed
  run's land commit, a dag lead's lane merges, a quick run's `BaseCommit..EndCommit`; an interleaved commit by
  nobody's run is not counted), `Commits` equal to their number, `Form` "tips".
- an initiative that is not autonomous, or whose project is not registered, returns an error saying which; a
  main landing whose runs recorded no commits returns a map with `Commits` 0 and no groups.

### Task 4: The report model
**Depends on:** Task 1 (reads `EffortReport` and `EffortChangeMap` from `gotypes.d.ts`)
**Files:** `frontend/app/view/agents/conductorreportmodel.ts`, `frontend/app/view/agents/conductorreportmodel.test.ts`, `frontend/app/view/agents/initiativeoverviewmodel.ts`

A pure `conductorReport(input)` that returns null for an initiative without `autonomy.reportdata` (the caller
then renders ReportCard), else everything the view draws: the header (title, badge `done` | `review`, summary,
"Finished HH:MM · duration"), six questions in the fixed order with key, question text, answer, tone
(`ok` | `warn` | `plain`), sub-line and lines (text, dot tone, parsed refs), What could break?'s guards and change
map (per group: color index, code/test flex, split label "20 code · 9 test", +/−, top subfolders, paths), and the
footer (landing line, `canMerge`, `landed`). Every answer, sub-line and line follows the header's per-row rules.
A ref parser (`parseReportRef`) returns chunk | run | commit, or null for anything else. The change-map input is a
state (`loading` | `ok` | `error` with its message), and What could break?'s sub-line says which. Exports
`workSpan` from the overview model for per-chunk work time; the overview model's cards are unchanged.

**Interfaces:** `conductorReport(i: { effort: Effort; map: ChangeMapState; now: number }): ConductorReport | null`,
`type ChangeMapState = { kind: "loading" } | { kind: "ok"; map: EffortChangeMap } | { kind: "error"; message: string }`,
`parseReportRef(s: string): ReportRef | null`, and the exported `ConductorReport` type the view renders.

**Acceptance:**
- null without report data; with it, six questions in the fixed order.
- a clause with a reading is an amber line; guards all `ok` answer "`m` of `m` guarded" green, one `caught`
  answers amber; spend present answers "$177.47" with "of $200" in the sub-line, absent answers the duration with
  "`r` runs, `w` workers" as the sub-line.
- metric "Final" 5610 → 4505 s gives "−20%" in What landed?'s sub-line and "5,610 → 4,505 s" in its line; with no
  metrics the sub-line counts runs, workers and commits, and each done chunk is a line with its name, its newest
  run's short id and its filed refs.
- What did it decide alone?'s sub-line is the first two calls joined; What's left? counts deferred chunks plus
  notes, its sub-line is the first note, a `warn` note is amber, and nothing left answers "Nothing".
- a branch in review has `canMerge`; a held merge keeps it and puts the reason in the landing line; a merged
  branch reads "merged `branch` → main" with `landed` and no `canMerge`; a main landing reads
  "landed on main · `n` commits" with `landed`.
- refs `#3`, `run:ff7791a0`, `98bcb592b` parse to chunk, run, commit; `13:23` and `#x` to null.

### Task 5: The report view, its tabs, the shared Merge and its scenario
**Depends on:** Task 4 (renders `ConductorReport`)
**Files:** `frontend/app/view/agents/conductorreport.tsx`, `frontend/app/view/agents/conductorreportstore.ts`, `frontend/app/view/agents/conductortab.tsx`, `frontend/app/view/agents/workspaceoverview.tsx`, `frontend/app/view/jarvis/effortmerge.ts`, `frontend/app/view/jarvis/effortmerge.test.ts`, `frontend/app/view/jarvis/autonomyband.tsx`, `frontend/app/view/jarvis/briefqueueactions.ts`, `frontend/app/view/jarvis/briefsurface.tsx`, `scripts/cdp/scenarios-conductor-report.mjs`, `scripts/cdp/scenarios.mjs`

The thin view drawn after the two boards (header with the `report.md` link, question card with rows that open in
place, What could break?'s guards and change map with its bar, folder rows and "Diff of these", the landing
footer), styled with the `@theme` tokens per DESIGN.md. The store holds the change map per effort oref in a jotai
atom (load through `RpcApi.EffortChangeMapCommand` with a timeout over the backend's, reloaded when the autonomy
state or `merge.commit` changes; a failed refetch keeps the cached map) and the openers: Open the diff and Diff of
these through `openDiff` on a project-origin compare scope, a commit ref on that commit against its parent, `#n`
and `run:<id>` as the header says, `report.md` through `openFile`. `effortmerge.ts` holds the merge call and its
notice text; the Hub band, the Brief queue's `merge-initiative` (its `effortMerge` dep in `briefsurface.tsx` and
the notice in `briefqueueactions.ts`) and the footer all use it. The Conductor tab renders the report as its whole
body and footer when the model returns one; the Initiative tab renders it in ReportCard's slot and skips drawing
the review wait card while it shows; both keep ReportCard when the model returns null. State changes and their
motion moments (docs/reference/motion-system.md): a question row opening (its lines reveal, the chevron turns) and
a folder pick (the row expands, the others dim), each with the existing tokens (`composerReveal`/`turnTransition`
or their kin).

The new `conductor-report` scenario, built on the `conductors` cockpit fixture as `conductor-tab` is, seeds two
initiatives (done on main; review on a branch) with report data into `effortDetailAtom` and their change maps into
the store's atom, stubs `RpcApi.EffortChangeMapCommand` and `RpcApi.EffortMergeCommand` by assignment (as
`auto-hub` stubs `EffortAutoCommand`) and restores them in teardown, and runs these steps, each with a screenshot:
1. "main: the done report on the Conductor tab": badge done, six questions, footer "landed on main", no Merge; its
   `report.md` link opens the report as a File tab.
2. "main: What could break? opens to its guards and the change map" (board Main).
3. "main: picking a folder shows its subfolders and Diff of these".
4. "main: Diff of these, the map's Open the diff and the footer's Open the diff switch to the Diff surface on the
   map's range".
5. "main: refs under What did it decide alone? and What landed? open": `#n` the Initiative tab on that chunk,
   `run:<id>` its run's row, a commit the Diff surface on that commit.
6. "branch: the review report with one Merge": badge review, exactly one Merge in the pane, no review wait card.
7. "branch: What could break? open with a folder picked" (board HG-Questions).
8. "branch: the change map loading, then failing": a pending stub shows the loading line, a rejecting one its
   message.
9. "branch: footer Merge held, then landed": the stub returns held, the footer keeps Merge and shows the reason;
   then landed, the stub's merge commit is set, and the footer reads "merged `branch` → main".
10. "hub: the band's Merge goes through the same call": the stub records one call for the band's press.
11. "initiative tab: the report in the report card's place, no review wait card".

**Acceptance:**
- the `conductor-report` scenario passes steps 1–11; `conductor-tab` and `conductor-pane` (whose done fixtures
  carry no report data) still pass with ReportCard, and `auto-hub` still passes.
- `effortmerge.ts`'s notice reads "Merged · `title`" for a landed result and "Merge held · `reason`" for a held
  one (unit test beside it); the band, the queue and the footer import it, and no other `EffortMergeCommand` call
  remains in the frontend outside the generated client.
- a change-map load failure shows its message in What could break?, not an empty map.
