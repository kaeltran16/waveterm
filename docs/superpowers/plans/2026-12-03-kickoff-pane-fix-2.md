# Kickoff on the Initiative tab: fix round 2 (t-5's open issues)

Final passed. This round takes the issues t-5 found and did not fix, because each one shows up in the kickoff this
plan built.

Decisions:
- **A handed-off kickoff stops waiting.** After a hand off, the conductor's brainstorm.json stays `done` with its
  `kickoff` and no `run` (conductor skill). So `brainstormWait` keeps returning the `handoff` wait, and an idle
  conductor reads as asking "ready to hand off" in the tree, the header, attention and the Initiative tab's amber dot,
  though the initiative is in `auto`.
  - The fix is in code, not the skill. Arc already knows the initiative's state: the `conductorsAtom` summary for the
    agent's tab carries `autonomy`. A model-written field would be a second source of truth.
  - The rule matches t-4's `renderedCard`: an unknown state (no summary yet) keeps today's behavior. Only a known state
    other than `kickoff` drops the kickoff's waits.
- **A failed first load recovers.** InitiativeTab shows "This initiative is gone" only while the effort is absent. A
  failed first load followed by the effort reaching the cache (the effort sync) draws the tab. A deletion after the tab
  drew it still reads gone.
- **Digits follow the drawn question.** `kickoffPickable` claims digits only for a question the tab draws: when
  `kickoffView(file).asked` is null, it returns 0.

### Task 1: a handed-off kickoff no longer waits on the user
**Depends on:** none
**Files:** `frontend/app/view/agents/brainstormmodel.ts`, `frontend/app/view/agents/brainstormmodel.test.ts`, `frontend/app/view/agents/brainstormstore.ts`, `frontend/app/view/agents/brainstormstore.test.ts`, `frontend/app/view/agents/agentheader.tsx`, `frontend/app/view/agents/agents.tsx`, `frontend/app/view/agents/agenttree.tsx`, `frontend/app/view/agents/autoopen.ts`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/workspacepane.tsx`, `scripts/cdp/scenarios-kickoff-tab.mjs`

**What to build:** `brainstormWaitOf` takes the agent's initiative autonomy state (`string | undefined`, from
`conductorsAtom[agent.id]?.autonomy?.state`). Each of its callers passes it. When the file has a `kickoff` and the
state is known and is not `kickoff`, the brainstorm waits on nothing. Every reader that derives "asking" from the wait
then stops: the tree line, the header, the session store's attention, auto-open and the Initiative tab's dot. A
callers-level choice of how to read the atom (hook or `get`) is the worker's, as each caller already reads its other
atoms.

**Acceptance:**
- The unit table for `brainstormWaitOf` covers these cases for a done kickoff file with no run:
  - state `auto`: no wait;
  - state `kickoff`: the `handoff` wait;
  - state unknown: the `handoff` wait.
- A non-kickoff file's waits are unchanged by any state passed.
- In the kickoff-tab scenario, the handed-off (S4) step no longer patches the agent to `working`. With the agent idle
  and the effort in `auto`, the step's screenshot shows no amber waiting dot on the Initiative tab, and the step
  asserts that.

### Task 2: a failed first load recovers, and digits follow the drawn question
**Depends on:** none
**Files:** `frontend/app/view/agents/workspaceinitiativetab.tsx`, `frontend/app/view/agents/workspaceinitiativemodel.ts`, `frontend/app/view/agents/workspaceinitiativemodel.test.ts`

**What to build:**
- InitiativeTab's gone notice shows only while the effort is absent from `effortDetailAtom`. That covers a failed load
  or an entry dropped after the tab drew it.
- Once the effort reaches the cache after a failed first load, the tab draws it with no remount.
- `kickoffPickable` returns 0 when `kickoffView(file).asked` is null.

**Acceptance:**
- The `kickoffPickable` table gains a row for a file where every line is settled and the question's part names no line.
  The row expects 0.
- With `loadEffortDetail` rejecting and the effort then set in `effortDetailAtom`, the tab leaves the gone notice. This
  is a rendering fix with no scenario step of its own: the kickoff-tab and workspace-initiative scenarios must still
  pass.
