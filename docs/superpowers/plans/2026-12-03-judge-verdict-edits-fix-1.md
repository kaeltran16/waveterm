# Judge verdict as edits: final-stage fix round 1

Fixes the two defects the End review found in the merged result. A slash command never carries the staged verdict:
Claude and pi read whatever follows a `/command` as its arguments, so `/compact` would take the verdict as its
instructions and `/clear` would drop it while the record is still stamped sent. The session-command bypass already
exists, and every slash command now gets it. The send with the verdict also records the person's text the way a plain
send does.

### Task 1: A slash command leaves the staged verdict staged, and a send with the verdict is recorded
**Depends on:** none
**Files:** `frontend/app/view/agents/judgemodel.ts`, `frontend/app/view/agents/judgemodel.test.ts`, `frontend/app/view/agents/renderedcomposer.tsx`, `frontend/app/view/agents/judgestore.ts`, `frontend/app/view/agents/agentsend.ts`, `scripts/cdp/scenarios-judge.mjs`

What to build:
- **Slash commands.** A pure `carriesJudge(text: string): boolean` in `judgemodel.ts` is false when the trimmed text
  starts with `/`, and true for any other non-empty text.
  - `renderedcomposer.tsx`'s `deliver` sends a staged box through `sendWithJudge` only when `carriesJudge(t)`.
  - Otherwise the box sends through `sendTypedText` on its own, the stage stays, and the record is not stamped.
  - The "Enter sends both" hint shows only when the box's current text carries the verdict, or the box is empty.
  - Bash, routed answers and session commands behave as today. A bare session command still opens the Session tab.
- **Sent prompts.** Move the `sentPromptsAtom` bookkeeping out of `sendTypedText` (`agentsend.ts`, "const sent =
  sentPromptsAtom(blockId)") into an exported helper `recordSentPrompt(blockId: string, text: string, ts: number)`.
  - `sendTypedText` calls the helper.
  - `sendWithJudge` takes the timestamp before the call and calls the helper with the trimmed text after
    `JudgeSendCommand` resolves.
  - The record holds the person's text only, not the verdict.
  - A failed send records nothing.

Acceptance:
- `judgemodel.test.ts` has a table for `carriesJudge` with these cases:
  - `/compact` → false
  - `  /clear` → false
  - `/judge again` → false
  - `fix the tests` → true
  - `a/b path` → true
- judge-verdict step, with a staged verdict:
  - Type `/compact` and press Enter, using the same key path as the existing typed-line step.
  - The scenario's RPC stub also records and answers `agentprompt`, as it already does `judgesend`.
  - The send reaches `agentprompt` with `/compact`, not `judgesend`.
  - The chip stays, and the tab still reads "Send now".
  - While `/compact` is in the box, the hint "Enter sends both" is absent.
- The existing staged-send step still sees `judgesend` with the typed text, and the chip leaves.
- After that send, the page store's `sentPromptsAtom` for the block holds the typed text.
