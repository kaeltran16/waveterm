Step two. Your pick stands as you wrote it in [PICK_PATH]; Arc keeps that copy, so do not edit it.

Here is what the agent proposed, the message that ended its last turn:

<proposal>
[PROPOSAL]
</proposal>
[RERUN_SECTION]
Check the proposal:

- List the claims the proposal stands on: the facts it states or assumes about the code, the data and the problem.
  Re-check each one against the code and the data yourself. Mark it `wrong` when you found it false, `held` when you
  confirmed it, and `unverified` when you could not settle it either way. Give the evidence in one line, naming what
  you read or ran (`ingest/lookup.go scans every row`).
- Find the strongest alternative the proposal rejected or passed over, and argue for it once, as its advocate would.
- Compare the proposal with your own pick: is it the same direction or a different one?
- Then take a stance: `agrees`, `partly` (right direction, with a doubt that matters) or `disagrees`.

Write only the JSON object to [REPORT_PATH], with no prose and no code fence around it:

{"stance":"agrees|partly|disagrees","headline":"...","why":"...","pick":{"direction":"same|different"},"claims":[{"status":"wrong|unverified|held","claim":"...","evidence":"..."}],"alternative":{"name":"...","argument":"..."}}

- `headline`: the chip's words, two to five, such as "Agrees", "Agrees with one doubt" or "Disagrees".
- `why`: one sentence for the user on why, naming the fact the stance rests on.
- `pick.direction`: `same` when your pick goes the proposal's way, else `different`.
- `claims`: every claim you checked, each with its `status`, the `claim` in a short line and its `evidence`.
- `alternative`: the rejected alternative's `name` and your `argument` for it, two or three sentences.

Then run this command, which ends your session:

[COMPLETE_LINE]
