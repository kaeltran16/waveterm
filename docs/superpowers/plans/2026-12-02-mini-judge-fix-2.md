# /judge fix round 2: the judged message's subject skips code

**Spec:** `docs/superpowers/specs/2026-12-02-mini-judge-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs judge-working judge-verdict judge-terminal judge-card`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\mini-judge\project\Pane.dc.html

## Decisions beyond the spec

- **Code fences are not headings.** Task 2's review noted that `headingRe` in `pkg/agentsessions/judgecut.go` matches a
  `#` line inside a fenced code block. Agent messages often carry a shell block whose first line is a `# comment`, so
  the Judge tab would read "Judging the agent's proposal at 13:44: install deps". The subject skips fenced lines (both
  ` ``` ` and `~~~` fences, the fence lines themselves included) when it looks for a heading and for the first line.
- **A sentence ends before a word that is not lowercase.** `sentenceEndRe` cuts "Use the cache, e.g. the bench" at
  "e.g.". A `.`, `!` or `?` ends the sentence only when the line ends there or the next word does not start with a
  lowercase letter. Simple, and it covers "e.g." and "i.e." in running prose; no abbreviation list.

### Task 1: The judged message's subject skips fenced code and abbreviations
**Depends on:** none
**Files:** `pkg/agentsessions/judgecut.go`, `pkg/agentsessions/judgecut_test.go`

**What to build:** in `judgecut.go`'s subject function (the loop over the judged text's lines that uses `headingRe`
and `sentenceEndRe`), lines inside a fenced code block, and the fence lines, are neither a heading nor the first
line. `sentenceEndRe` ends a sentence at `.`, `!` or `?` only when followed by the line's end or by whitespace and a
character that is not a lowercase letter. No view or visual state changes, so no scenario step.

**Acceptance:**
- The table in `TestCutForJudgeJudgedMessage` (`judgecut_test.go`, the heading / first sentence / 60-character
  cases) gains: a message whose only `#` line is inside a ` ```bash ` fence takes its first sentence as the subject;
  the same inside a `~~~` fence; a message that opens with a fence takes the first prose line after it; a real heading
  after a fenced `#` line wins; "Use the cache, e.g. the bench run. Then ship." gives "Use the cache, e.g. the bench
  run."
- Every existing case in that table still passes.
- `go test ./pkg/agentsessions -run TestCutForJudge` passes.
