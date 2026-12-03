<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# Positronic Commands & Skills Reference (AGY)

`positronic-agy-plugin` is a thin adapter over `positronic_ai` (`positronic-agent-interface`). High-frequency memory retrieval and compaction actions are exposed as Antigravity skills, while setup and administrative actions run through the bundled `positronic` CLI wrapper (`dist/cli.js`).

## Bundled AGY Skills (5-skill catalog budget)

Only five curated skills ship in `skills/` to keep per-turn catalog overhead small:

| Skill / Slash | Purpose | Underlying PAI command |
| --- | --- | --- |
| `memory` (auto-discovered) | Positronic-first guidance for retrieving prior context before scanning files | `recall`, `ask`, `query` |
| `/positronic-recall` | Fuzzy recall across federated brains (supports `--consolidation only\|first`, `--k`, `--context`) | `python3 -m positronic_ai recall "<topic>" --json` |
| `/positronic-ask` | Full polytemporal dossier for a tracked entity ordered by `tau` and `wall` | `python3 -m positronic_ai ask "<object>" --json` |
| `/positronic-consolidate` | Write a `kind='consolidation'` milestone summary into the live brain | `python3 -m positronic_ai consolidate "<summary>" --arousal 0.4 --json` |
| `/positronic-prune` | Run `tau`-decay pruning on the live brain per its retention profile | `python3 -m positronic_ai prune --json` |

## CLI Reference (`positronic <verb>`)

Installing `@shing.wong/positronic-agy-plugin` exposes the `positronic` binary (`dist/cli.js`), which forwards every verb to `<python> -m positronic_ai <verb>`:

| Command | Description | Example |
| --- | --- | --- |
| `positronic init` | Create or configure a local brain under `.positronic/` | `positronic init --brain kairos --profile balanced --embed lexical --json` |
| `positronic info` | Show installed version, `engram_tag`, brains, and embedding tiers | `positronic info --json` |
| `positronic stats` | Show episode counts and profiles per brain | `positronic stats --brain kairos --json` |
| `positronic config` | Read or update retention profile, embed tier, or live mode (`archival` requires `--confirm`) | `positronic config profile archival --brain kairos --confirm --json` |
| `positronic recall` | Fused recall across federated brains | `positronic recall "compaction worker" --consolidation only --json` |
| `positronic ask` | Full entity dossier with all `tau`-ordered sightings | `positronic ask "positronic-agy-plugin" --json` |
| `positronic query` | FTS5+RRF search, read-only `--sql`, `--anchors`, `--objects`, `--sightings` | `positronic query --anchors --brain kairos --json` |
| `positronic ingest` | Manually ingest a note into the live brain | `positronic ingest "shipped v0.1.0" --arousal 0.5 --json` |
| `positronic prune` | Run `tau`-decay pruning on the live brain | `positronic prune --json` |
| `positronic consolidate` | Record a consolidation summary episode | `positronic consolidate "Phase 3 complete" --arousal 0.4 --json` |
| `positronic wake` | Print the startup orientation brief (top anchors + today's consolidations) | `positronic wake --json` |
| `positronic brain-test` | Probe encode and recall latency | `positronic brain-test --k 3 --json` |
| `positronic llm-stat` | Check BGE-M3 and llama embedding tier health | `positronic llm-stat --json` |
| `positronic llm-setup` | Show setup instructions for embedding tiers (`--tier 1\|2\|3`) | `positronic llm-setup --tier 3 --json` |
| `positronic update` | Check or run background updates (`--check`, `--status`, `--tail`) | `positronic update --check --json` |
| `positronic delete` | Delete a brain and its SQLite store (requires `--force`) | `positronic delete --brain scratch --force` |

## Runtime Behavior

### Python binary resolution

Antigravity GUI and IDE sessions launched from desktop environments may not inherit your shell `PATH` or active virtualenv. Both hooks and `positronic` resolve Python in strict order:

1. `POSITRONIC_PYTHON` environment variable (if set)
2. `~/.local/share/positronic/venv/bin/python3` (if executable)
3. `python3` on `PATH`

### Project root resolution

Hooks resolve the workspace root for PAI in order:

1. `payload.cwd` (skipped when it points to a noise directory such as `$HOME`, `/`, or temp dir)
2. First non-noise directory in `payload.workspacePaths`
3. `POSITRONIC_PROJECT_DIR` environment variable
4. First non-comment path in `~/.config/positronic/project`
5. Fallback to `payload.cwd`

### Lifecycle hooks and non-blocking compaction

- `SessionStart` (`dist/hooks/session-start.js`): runs read-only `wake --json` and injects a startup brief via `injectSteps` when a workspace brain is initialized. Returns `{}` silently otherwise.
- `PreInvocation` (`dist/hooks/pre-invocation.js`): deduplicates and ingests `lastUserInput` (`--role user`, 4000-char cap). When a step-count compaction boundary is detected, it immediately spawns detached `dist/hooks/compact-worker.js` (logging to `~/.cache/positronic/prune.log`), resets the baseline watermark so the post-compaction recall reminder fires once per compaction, and exits `0`.
- `Stop` (`dist/hooks/stop.js`): reads `transcriptPath` backward in 8 KB chunks (tolerating partial trailing JSON lines and retrying once after 50 ms on flush lag), ingests the latest assistant `PLANNER_RESPONSE` (`--role assistant`, 4000-char cap), or falls back to `consolidate "turn boundary"` on `NO_TOOL_CALL`.

Optional fixed-cadence PAI counters for very long sessions without compaction:

```bash
positronic config consolidate_every 300
positronic config prune_every 1000
```

### PII firewall

Local brain state lives in `.positronic/brains/<name>/memory.db`. Keep `.positronic/` and `*.db` in `.gitignore` and never commit brain databases.
