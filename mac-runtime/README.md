# Luck Society Mac runtime

Run existing sports model protocols directly on this Mac. Discord uses gateway connections; local scans, schedules, encrypted SQLite state and publication limits need neither Cloudflare Workers nor GitHub Actions execution.

## Current deployment

The prepared installation lives in `/Users/danielreiss/Documents/Codex/LuckSocietyRuntime`. The runtime package is under `sources/lucksociety-nfl-dashboard/mac-runtime`; its private `.state/config.json` points to the existing local model sources and Python environment. Research paths retain compatibility links. No secret values belong in this repository.

1. Open **Install on this Mac.command** from Finder or a normal Terminal. It identifies any local setup preview before stopping it, runs offline validation, and installs or restarts `com.lucksociety.models` in your login LaunchAgents. It never stops an unrelated listener.
2. Open `http://127.0.0.1:8788/`. The Mac must be logged in, awake and online; leave the lid open. A keep-awake assertion lasts with the service. It does not survive logout, power loss or a closed-lid sleep.
3. Enter existing app bot credentials into the local screen. They are checked against their exact Discord application IDs and saved to macOS Keychain. Keep the current registered slash commands. No new bot creation is required.
4. Activate each app after its gateway is connected and its dependencies are ready. The runtime then clears that app's old HTTP interactions endpoint. Preserve the recorded endpoint for rollback.
5. Move PolySharp's historical paper journals, actual publication rows and ambiguous reservations before activating its app or scheduled alerts. Use the read-only `scripts/import-polysharp-state.mjs` after disabling the old Cloudflare cron triggers. The helper refuses to import an empty state or overwrite an active installation. Configure its temporary read credential locally with `scripts/configure-secret.py migration`; do not pass tokens as command arguments. Stop the service before importing, then restart it.
6. Enable native schedules only after all apps are connected, the history import is verified, and the old Cloudflare timers are disabled. Existing Cloudflare resources are retained until the cutover is actually verified; this code does not delete them.

macOS denied Keychain writes and LaunchAgent bootstrap from the Codex preview sandbox during preparation. Running the installer in the user's normal Terminal is required; the preview does not claim that automatic startup works. Credential entry remains disabled while Keychain is unavailable.

## Preserved behavior

Commands: `/soccer`, `/nba`, `/nhl`, `/nfl`, `/cfb`, `/cbb`, `/ufc`, `/tennis`, `/lol`, `/polysharp`, `/predictions`. Public app IDs and existing restrictions are in `lib/catalog.mjs`.

Each sports command runs its original fresh-input, model-fit/simulation, freeze, market-comparison and guarded-delivery sequence. Raw historical caches are reusable; prior price outputs are archived before comparison and a failed comparison does not become a cached recommendation. Existing probability, EV, score-consistency, lineup, freshness, fee and depth checks are preserved. Tennis's existing betting pause remains in force. No wagering orders are submitted.

Two model repositories can run concurrently, with one job at a time per repository. This serializes NFL, CFB, CBB and UFC's shared files. Interrupted model requests are marked interrupted rather than resuming with old inputs. A subprocess guard terminates the model if its owning process disappears. Local records preserve delivered payloads and fresh pregame evaluation captures.

The LoL scanner also needs its existing `LOLESPORTS_API_KEY`, entered locally or configured via `scripts/configure-secret.py lol`. Public client inspection did not recover it; no guessed credentials or cached forecast is substituted.

## Native PolySharp storage

`lib/load-polysharp.mjs` loads the existing scanner and policy code with a local Workflow interface. Encrypted SQLite replaces KV and Workflow checkpoints; separate local SQLite objects enforce the original global card and API-admission limits. Waiting parents release execution capacity for children. Checkpoints survive restart. An ambiguous interrupted publication is not automatically retried. The read-only import restores published and ambiguous slots separately, and re-queues needed closing/settlement observations. Short-lived API caches can rebuild; frozen paper records are retained.

The Cloudflare module name is an interface shim, not an external connection. Normal native processes reject `*.workers.dev`, `*.pages.dev` and Cloudflare administrative/storage endpoints. Only the explicitly invoked, one-time import helper calls Cloudflare's read-only API.

## Setup, validation and maintenance

Node 22.15+ and the Python scientific dependencies are required. On a fresh Mac, run `npm ci` in this folder and compile the Keychain helper:

```sh
clang scripts/keychain.c -framework Security -framework CoreFoundation -o scripts/keychain-helper
npm test
npm run doctor
```

The prepared Mac uses a dedicated Python environment at `LuckSocietyRuntime/.venv`. Python and package versions should be kept stable across prospective comparisons. The runtime reads its own ignored `.state/config.json`; edits to repository code do not require changing the statistical model.

Static local dashboards are under `/dashboard/nba/`, `/dashboard/nhl/`, `/dashboard/soccer/`, `/dashboard/nfl/`, `/dashboard/cbb/`, `/dashboard/tennis/`, `/dashboard/lol/` and `/dashboard/polysharp/`. Served API links use the local providers. The published GitHub Pages sites are separate snapshots, not proof that the local runner is active.

Logs are bounded and redact credentials, including secrets split across subprocess output chunks. Persistent job metadata never stores Discord interaction credentials. Job payloads and paper-state values use a Keychain encryption key. Free disk space below 512 MB blocks new model runs. Additional disk headroom is needed for long-term archives; do not delete prediction or publication records to make room without a reviewed retention plan.

This migration package is not proof of live Discord delivery, reliable startup or stronger predictive accuracy. Confirm actual gateway receipt, original model outputs, restart behavior and native scheduling before decommissioning the previous services.
