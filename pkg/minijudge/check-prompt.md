Step two. Your pick stands as you wrote it in [PICK_PATH]; Arc keeps that copy, so do not edit it.

Here is what the agent proposed, the message that ended its last turn:

<proposal>
[PROPOSAL]
</proposal>
[RERUN_SECTION]
Check the proposal:

- Go through the proposal's steps in its own order and say what you would do with each: `keep` it, `change` it,
  or `drop` it. Then add the steps your own pick needs that the proposal lacks, as `add`. Give each edit a one-line
  `note` saying why.
- List the claims each step stands on: the facts it states or assumes about the code, the data and the problem.
  Re-check each one against the code and the data yourself. Mark it `wrong` when you found it false, `held` when you
  confirmed it, and `unverified` when you could not settle it either way. Give the evidence in one line, naming what
  you read or ran (`ingest/lookup.go scans every row`). Put a claim under the step it stands on; the claims that
  stand under the proposal as a whole go in the top-level `claims`.
- Find the strongest alternative the proposal rejected or passed over, and argue for it once, as its advocate would.
- Compare the proposal with your own pick: is it the same direction or a different one?
- Then take a stance: `agrees`, `partly` (right direction, with a doubt that matters) or `disagrees`.

Write only the JSON object to [REPORT_PATH], with no prose and no code fence around it:

{"stance":"agrees|partly|disagrees","headline":"...","why":"...","pick":{"direction":"same|different"},"edits":[{"kind":"keep|change|drop|add","text":"...","note":"...","claims":[{"status":"wrong|unverified|held","claim":"...","evidence":"..."}]}],"claims":[{"status":"wrong|unverified|held","claim":"...","evidence":"..."}],"alternative":{"name":"...","argument":"..."}}

- `headline`: the chip's words, two to five, such as "Agrees", "Agrees with one doubt" or "Disagrees".
- `why`: one sentence for the user on why, naming the fact the stance rests on.
- `pick.direction`: `same` when your pick goes the proposal's way, else `different`.
- `edits`: at least one. The proposal's steps in its own order, each with its `kind` (`keep`, `change` or `drop`),
  its `text` (the step in a short line, in the proposal's words), the `note` and the `claims` it stands on; then
  your `add` steps. Leave a claim's `claim` empty when the step itself is the claim and only its evidence matters.
- `claims`: the claims under the proposal as a whole that belong to no one step, each with its `status`, the `claim`
  in a short line and its `evidence`. Every claim you checked is in an edit or here.
- `alternative`: the rejected alternative's `name` and your `argument` for it, two or three sentences.

Then run this command, which ends your session:

[COMPLETE_LINE]
