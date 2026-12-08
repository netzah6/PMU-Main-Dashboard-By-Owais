# AI agent — Mac Mini browser worker

Approved agent cards (status `queued_browser`) are done here, in a real Chrome
signed in to GoHighLevel, with screenshots sent back to the card and to the
owner's phone. The dashboard never texts clients.

## One-time setup (on the Mac Mini)
1. System Settings → Energy: *Prevent automatic sleeping when the display is off*,
   *Start up automatically after a power failure*, *Wake for network access*.
2. Install Node 20+, Google Chrome, and Claude Code (`npm i -g @anthropic-ai/claude-code`);
   run `claude` once and sign in.
3. Put this `worker/` folder on the Mac Mini and run `bash setup-mac-mini.sh`.
   It prints a new key → add it in Vercel as `AGENT_WORKER_SECRET` and redeploy.
4. `node ~/.pmu-agent/agent-worker.mjs login` → sign in to GoHighLevel with the
   **AI Agent** agency user (tick "remember this device"), then quit that Chrome.
5. `node ~/.pmu-agent/agent-worker.mjs once` → test on one approved card.
6. `launchctl load -w ~/Library/LaunchAgents/com.pmu.agent-worker.plist` → runs for good.

The AI tab's 🕵️ Agent panel shows "Mac Mini online" once it checks in.
Each run's files (screenshots, Claude output) are in `~/.pmu-agent/runs/`.

## Security (run `bash security-check.sh` — it only reports, changes nothing)
- FileVault on, firewall on, no automatic login, password right after the screen locks.
- Remote Login and Screen Sharing off unless you use them.
- macOS kept up to date; the Mac is used ONLY for the agent (no personal email/browsing).
- The GoHighLevel user (aiagent@pmu-bookings.com) has no Conversations, Marketing, Payments,
  Phone or Agency-settings access — and can be switched off in GHL in seconds.
- `~/.pmu-agent/.env` (the worker key) stays private (mode 600); never paste it into a chat.

## If the dashboard says "Mac Mini offline"

The worker restarts itself when it hangs or crashes (watchdog + launchd KeepAlive, 10/19/2026), and the owner gets one text per outage. If it still shows offline, on the Mini:

```bash
launchctl kickstart -k gui/$(id -u)/com.pmu.agent-worker
```

Then check it is talking to the dashboard:

```bash
tail -5 ~/.pmu-agent/worker.log
```

If the log says Claude is signed out, open Terminal on the Mini, run `claude`, sign in, then run the kickstart line again.

## Updating the worker on the Mini

After a change to `worker/agent-worker.mjs` lands on main, on the Mini (repo cloned there):

```bash
git -C ~/PMU-Main-Dashboard-By-Owais pull && cp ~/PMU-Main-Dashboard-By-Owais/worker/agent-worker.mjs ~/.pmu-agent/agent-worker.mjs && launchctl kickstart -k gui/$(id -u)/com.pmu.agent-worker
```

## Self-update (10/19/2026)

The worker checks GitHub `main` once an hour while idle and installs a changed `worker/agent-worker.mjs` by itself (syntax-checked first; launchd restarts it). After a worker change lands on main, nothing has to be done on the Mini. One-off install of the current file, if ever needed:

```bash
curl -fsSL https://raw.githubusercontent.com/netzah6/PMU-Main-Dashboard-By-Owais/main/worker/agent-worker.mjs -o ~/.pmu-agent/agent-worker.mjs && node --check ~/.pmu-agent/agent-worker.mjs && launchctl kickstart -k gui/$(id -u)/com.pmu.agent-worker
```

## Long Claude sign-in (about 1 year)

The normal sign-in (`claude auth login`) runs out about every 4 weeks (11/10 and 12/08/2026). To avoid that:

1. In Terminal on the Mini: `claude setup-token` → sign in in the browser → Terminal shows a long token. Select it and copy it (Cmd+C). Never paste it in a chat.
2. `echo "CLAUDE_CODE_OAUTH_TOKEN=$(pbpaste)" >> ~/.pmu-agent/.env`
3. `launchctl kickstart -k gui/$(id -u)/com.pmu.agent-worker`

The worker (v12+) passes that token to every Claude run. If Claude is signed out anyway, the worker stops taking tasks, files a "Mac Mini: Claude sign-in ran out" alert, texts the owner once, and starts again by itself when a tiny test run works.
