# Answer Arc from your phone

Remote mode puts your live agents on an installed iPhone web app with what waits on you in their rows
(a question, a permission prompt, an initiative's check-in), and lets you answer it there. Every live
agent can also be driven from it (see Drive an agent below). It runs only while you turn it on: off means the
tunnel and the phone listener are both stopped. Designs:
`docs/superpowers/specs/2026-10-27-answer-arc-from-phone-design.md`,
`docs/superpowers/specs/2026-11-03-arc-pwa-more-design.md` and
`docs/superpowers/specs/2026-12-03-remote-mode-rethink-design.md`, which replaces the hand-over of the
second.

The phone reaches Arc through a Cloudflare named tunnel behind Cloudflare Access. Arc never holds a
Cloudflare API token; it holds only the tunnel token, in its secret store.

## Set up

1. **Install cloudflared** on the PC: `winget install --id Cloudflare.cloudflared`.
2. **Create a named tunnel** in the Cloudflare dashboard (Zero Trust, Networks, Tunnels). Add a
   public hostname on your own domain (for example `arc.example.com`) pointing at
   `http://localhost:47821` (the default port; use your own if you pass `--port` below). Copy the
   tunnel token the dashboard shows.
3. **Create an Access application** (Zero Trust, Access, Applications, self-hosted) for that
   hostname, with one policy that allows only your email, by one-time PIN or Google. Note the team
   name (the part before `.cloudflareaccess.com`) and the application's AUD tag (on the
   application's overview).
4. **Give Arc the details.** The token is read from stdin, never a flag, so it stays out of the
   process list and your shell history:

   ```
   wsh remote setup --team <team> --aud <aud-tag> --email <you@example.com> --hostname arc.example.com [--port N]
   ```

   Type the token at the `Tunnel token:` prompt, or pipe it in. Setup prints the status; a re-setup
   keeps the stored phone subscription.
5. **Turn it on:** `wsh remote on`. `wsh remote status` shows whether the tunnel is `up`, and
   `wsh remote off` turns it off. The cockpit shows the same state.
6. **On the iPhone**, open `https://arc.example.com` in Safari and log in. Share, Add to Home
   Screen. Open Arc from the new home-screen icon (push only works from the installed app), and tap
   **Turn on notifications**.

`wsh remote status` reads, for example:

```
Remote mode: on
Address: https://arc.example.com
Local port: 47821
Tunnel: up
Phone: subscribed (1)
Setup: complete
```

If it prints `cloudflared not found`, install it as in step 1.

## Check the login on a real iPhone

The home-screen app keeps its own cookies apart from Safari, and the Access login redirects to the
team's cloudflareaccess.com address, which may open outside the installed app and never bring the
login back. Check this once, as the first use of the finished feature:

1. With remote mode on, open the installed app from the home screen and log in from inside it.
2. Have an agent ask a question and wait for the push on the phone.
3. Open the app from that push.
4. Answer the question, and see the agent continue at the desk.

A failed login looks like one of these:

- the login page opens in Safari instead of inside the installed app, and the app stays on the login;
- the app loops back to the login after you finish it.

If the login cannot be completed inside the installed app, report what you saw instead of
loosening anything. The Access check on every request and the owner-email lock stay as they are;
nothing is bypassed to make the login work.

## The list

With remote mode on, the phone page lists every live claude or pi session in a terminal: orchestrator
leads, conductors and the workers an agent started included. Left out are a run's own workers (task
workers, reviewers, stage sessions and lead-started children), codex sessions, stopped workers, and
sessions that exited back to their shell.

Agents are grouped by project: the channel's name, else the working folder's. Projects with something
waiting on you come first, longest wait first, then the rest by latest activity. In a project, waiting
agents come first, then working, then idle. What waits is answered in its agent's row:

- **A question**: Answer opens its options. One from an agent the list leaves out has a row of its own, with
  no transcript to open. A question a worker put to its lead is the lead's and does not show.
- **A permission prompt**: Approve or Deny, as under Drive an agent.
- **An initiative's check-in**: Keep going or Stop, in its conductor's row. Nothing new starts in the
  initiative until you choose, and typing to the conductor does not answer it. One that finished on main
  shows Acknowledge. An initiative whose conductor is gone has its own row, and answering its check-in starts a
  new conductor.

Something already answered at the desk says so when you press it, and the list refreshes. Whatever else
waits on you (held, blocked and unverified runs, branch reviews, held merges) is below the projects, to
clear at the desk.

The phone buzzes for each new question, check-in and finished initiative, and for each new item that waits
at the desk, but not for a permission prompt or a finished turn.

## Drive an agent

Tap an agent, or **Open the transcript** in a row that waits, to open its chat. There you read its transcript, send the next prompt, stop a turn, and
approve or deny a Claude Code permission prompt. What you type reaches the session as your own input.

- **Approve** allows that one call. On a plan it picks "Yes, manually approve edits", so a tap on the
  phone never puts an agent in auto mode.
- **Deny** rejects it, and what you typed in the box goes to the agent as the reason.
- A prompt Arc has no record of, or several at once, shows "answer it at the desk".

Every press checks the agent again first, so nothing lands in a bare shell. When the agent exits or its
tab closes, its chat says so about 15 seconds later. An agent that drops out for less (seen once on a
live claude session) stays listed, and presses on it are refused until it is back. wavesrv logs each
drop-out with its reason (`remote mode: the agent in tab ...` in `waveapp.log`).

Tapping a push opens the list.

## Turning it off

`wsh remote off`, the cockpit's remote switch, or **Turn off remote mode** at the foot of the phone
page. The page then goes offline and the PC may sleep again.
