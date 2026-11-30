# Arc boot lag: stop loading every tab ever kept

## Intent and why

Since late November Arc freezes for 5-10 seconds about 11 seconds after every startup. The backend is ready
in under a second; the freeze is the cockpit's renderer. It stops reading its websocket, the backend drops
the socket after its 10-second write timeout, and requests in flight (the harness catalog) fail.

The cause is how the cockpit finds its sessions. Its roster is "every tab in the workspace, minus the ones
that are not live", and nothing records which tabs are live. So at boot the cockpit opens every tab, then its
terminal block, then reads that block's last agent status, each as its own request (about 1,900 for the
625 tabs kept today). Every answer rebuilds the whole roster. All of that work finds 2 live agents.

Tabs pile up because nothing closes a session's tab when it ends: only the user, an orchestrator run's lead
closing, or a worker that failed to start removes one. Of the 625 tabs, about 18 saw activity in the last
week, and after a restart none of the exited agent tabs can be reached. The roster hides any agent tab
without a status, statuses do not survive a restart, and Resume from Sessions opens a new tab.

The fix: boot work follows the handful of sessions the cockpit shows, never the number of tabs kept, and the
kept pile stays small.

## Goals, non-goals, anti-goals

- **Goal:** boot never freezes, and boot cost stays flat however many sessions pile up between restarts.
- **Goal:** the tab pile stays small: dead tabs are deleted where they come from.
- **Non-goal:** batching the per-object loads. Lazy loading makes them few.
- **Non-goal:** moving roster rows (labels, groups, numbering) to the backend. The backend only names which
  tabs to load.
- **Non-goal:** changing what the Agent tree or the Cockpit shows.
- **Anti-goal:** a session that should show never appears because no path added its tab.
- **Anti-goal:** deleting a tab with a running process, the tab the user is on, a worker that still owes its
  parent an answer, or a tab that an unfinished run or its Resume needs.

## Decisions

### Delete dead tabs at the source

Dead tabs are deleted where they come from, and the existing roster code stays as it is. Why: those tabs
already show nothing after a restart, so deleting them hides nothing, and it makes every reader cheaper,
including the backend's own boot reads, which load every tab.

### The startup sweep

At backend start, before the cockpit connects and before interrupted runs are marked and workers are
resumed, delete every agent tab (a tab whose session agent is a harness, not a plain terminal), except:

- the workspace's active tab;
- a worker an agent started, while its parent tab survives the sweep;
- the parent tab of a worker that owes or holds an answer for it, so that worker's boot resume still runs
  and delivers its answer to the parent instead of being settled as an orphan;
- every tab of an orchestrator run that is not done or cancelled, blocked included, since its lead may still
  have a gate to triage;
- every tab of a quick run that is not done, cancelled or blocked. A blocked quick run's tabs are swept: its
  Resume already reopens the worker in a new tab when the old one is gone.

A run cut off by the restart still reads executing when the sweep runs, so its tabs are kept and it resumes
as today. Plain terminals and other non-agent tabs stay. Tab ids in the workspace with no tab behind them are
dropped. Deletion goes through the existing tab deletion, close hooks included. Why: every tab this deletes
is already unreachable after a restart, and the existing deletion keeps the session's initiative record.

### When a run's tabs close

When an orchestrator run ends, its worker tabs close at once, the way its lead already closes. A quick run's
agent tab is not closed when the run ends; it stays until the next startup sweep. Why: the Run tab shows a
worker's transcript and the code already copes with a finished worker's tab being gone, while a quick run's
agent is where the user reads the answer and may follow up.

Usage attribution keeps working: it falls back to worker tabs only for runs that recorded no session ids
(1 of 1,223 runs in the last 14 days).

### Lazy loading: the backend picks which tabs load

At boot, one new call returns the ids of the tabs the cockpit shows (non-agent tabs, the active tab, and
agent tabs with a retained agent status), together with those retained statuses. The cockpit loads and walks
only that set. A tab joins the set when:

- the workspace gains it (a tab created after boot);
- its terminal block reports an agent status;
- the app opens it.

The seed's statuses fill the per-block status atoms and mark them settled, so the per-block status reads at
boot go away. Every place that walks the workspace's tab list walks the loaded set instead: the roster, the
list of session working folders, the Cockpit's first-load gate, and the shell's check of which tabs exist.

Why: only the backend can tell an agent tab from a plain terminal without loading it, and it already reads
every tab at boot. What the tree shows stays the same, since the skipped tabs are agent tabs with no status,
which it already hides. On a page reload, retained statuses still exist and the seed returns them, so
sessions that were live before the reload still show.

### Cheap roster rebuilds

Numbering project-named agents ("waveterm", "waveterm 2", ...) looks taken names up in a set instead of
scanning a list inside a loop. Why: one rebuild over the real 625 sessions takes 7.3 ms because that cost
grows with the cube of same-project agents, and a rebuild runs on every agent status change, not only at
boot.

## Left to the builder

- One log line with the number of tabs the sweep removed.
- Table-driven tests of the sweep's keep rule.
- How a status event finds its tab: through the block's parent tab, or a block-to-tab map sent with the seed.
- A cockpit scenario step that shows a tab created after boot appearing in the Agent tree.
