# Audit fixes B, round 2: the Settings startup picker and a stale comment

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc/wshremote`

Closes what round 1 left of its own findings. Read the kickoff file first: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

### Task 1: The Settings startup picker shows the surface Arc opens on
**Depends on:** none
**Files:** `frontend/app/view/agents/settingssurface.tsx`, `frontend/app/view/code/codemutate.ts`

Two leftovers from round 1, both small; fix each with the least code that closes it.

1. a2b-R4 (rest of the finding): "The Settings picker also shows no valid current value." Round 1 made `coerceStartupSurface` (`frontend/app/view/agents/cockpitprefsstore.ts`) fall back to `DEFAULT_STARTUP_SURFACE` for any key it does not know, and `cockpit-root.tsx:86` opens Arc through it. But `GeneralSection` in `settingssurface.tsx` still highlights the raw stored value (`startup === k`), so a stored retired key such as "radar" highlights no option, though Arc opened on the default. Make the picker highlight the surface Arc actually opens on, by reading the stored value through `coerceStartupSurface`. Also make the `general.startup` changed check in the same file read the coerced value, so a stale key does not show as changed from the default. Do not change `cockpitprefsstore.ts`. This is a rendering fix in a `.tsx`, and `coerceStartupSurface` is already covered by its table test, so it gets no new test (the repo rule for a rendering fix).
2. b2b-R1 follow-up: the header comment of `frontend/app/view/code/codemutate.ts` (around line 6) says "the write still surfaces the backend's error instead of trusting this". For a new file, the backend write never refused an existing path; since round 1, `createEntry` in `codestore.ts` stats the path before the write and refuses it. Correct the comment so it says the disk is checked at the mutation (the stat before a create, the backend's own error otherwise) rather than trusting the index snapshot. Comment only: no code change in this file.
