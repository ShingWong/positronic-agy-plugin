# Positronic — Memory for Google Antigravity (AGY)

### Federated, polytemporal, tensor-grounded memory that outlives the session

[![License: AGPL-3.0-or-later OR LicenseRef-Commercial](https://img.shields.io/badge/License-AGPL--3.0--or--later%20OR%20LicenseRef--Commercial-blue.svg)](LICENSE)
[![SQLite Powered](https://img.shields.io/badge/Storage-SQLite-lightgrey)]()
[![Local First](https://img.shields.io/badge/Local--First-success)]()

Positronic gives Google Antigravity agents a local memory that persists across sessions, weeks, and projects.

This repository is a native Antigravity plugin (`plugin.json`, `hooks.json`, `assets/logo.svg`, `rules/AGENTS.md`, `skills/`) and zero-dependency npm package (`@shing.wong/positronic-agy-plugin`). It is a thin adapter that delegates every memory operation to `positronic_ai` (`positronic-agent-interface`) over local SQLite brains stored in `.positronic/brains/<name>/memory.db`.

## Design principles

- **Thin adapter over PAI** — Every hook, skill, and CLI command delegates to `positronic_ai`. No direct SQLite access and no duplicated engine logic.
- **Native Antigravity bundle** — Uses AGY lifecycle hooks (`SessionStart`, `PreInvocation`, `Stop`), always-on rules (`rules/AGENTS.md`), and five curated skills (`skills/*/SKILL.md`).
- **No MCP** — Follows Project Positronic architecture by using shell hooks, skills, and CLI delegation instead of an MCP server.
- **Non-blocking compaction** — Compaction boundaries spawn a detached background worker (`dist/hooks/compact-worker.js`) logging to `~/.cache/positronic/prune.log` so model latency is never blocked.
- **Local-first and auditable** — Tier 1 lexical recall (FTS5) works with zero model setup. All memory state stays in local SQLite tables.
- **PII firewall** — Local brain state (`.positronic/`, `*.db`) is gitignored and excluded from npm packages.

## Install

### Global Antigravity plugin (default)

```bash
curl -fsSL https://raw.githubusercontent.com/ShingWong/positronic-agy-plugin/main/install.sh | bash
```

Links the built plugin into `~/.gemini/config/plugins/positronic`.

### Project-local Antigravity plugin

```bash
curl -fsSL https://raw.githubusercontent.com/ShingWong/positronic-agy-plugin/main/install.sh | bash -s -- --project
```

Links the built plugin into `.agents/plugins/positronic` in the current project.

### npm CLI package

```bash
npm install -g @shing.wong/positronic-agy-plugin
```

Provides the `positronic` CLI wrapper (`dist/cli.js`) forwarding all verbs to `positronic_ai`.

## Quick start

```bash
positronic init --brain kairos --profile balanced --embed lexical
positronic recall "memory engine" --json
positronic stats --json
```

## Lifecycle hooks

| AGY Hook | Handler | Behavior |
| --- | --- | --- |
| `SessionStart` | `dist/hooks/session-start.js` | Read-only `wake --json`; injects startup brief via `injectSteps` when a brain is initialized. |
| `PreInvocation` | `dist/hooks/pre-invocation.js` | Deduplicates and ingests `lastUserInput` when `capture_user` is enabled (`--role user`, 4000-char cap). Honors `live: false`. On step-drop compaction, spawns detached `dist/hooks/compact-worker.js` and emits a once-per-compaction recall reminder. |
| `Stop` | `dist/hooks/stop.js` | Reads `transcriptPath` backward in 8 KB chunks (tolerating partial JSON lines with a single 50 ms retry), ingests the latest `PLANNER_RESPONSE` (`--role assistant`), or writes a turn boundary on `NO_TOOL_CALL`. |

All hooks fail open: errors return `{}` on stdout and exit `0` so Antigravity is never blocked.

## Skills and CLI

Five curated skills ship in `skills/` to keep the per-turn skill catalog compact:

- `memory` — auto-discovered Positronic-First retrieval workflow (`recall`, `ask`, `query`).
- `/positronic-recall` — fuzzy recall across federated brains.
- `/positronic-ask` — full `tau`-ordered object dossier.
- `/positronic-consolidate` — record a consolidation summary milestone.
- `/positronic-prune` — run `tau`-decay pruning on demand.

Setup and administrative verbs (`init`, `info`, `stats`, `config`, `query`, `brain-test`, `llm-stat`, `llm-setup`, `update`, `delete`) run through the `positronic` CLI binary. See [docs/commands.md](docs/commands.md) for the complete reference.

## Python and project root resolution

Desktop GUI and IDE sessions may not inherit your shell `PATH` or virtualenv. Python is resolved in order:

1. `POSITRONIC_PYTHON`
2. `~/.local/share/positronic/venv/bin/python3` (if executable)
3. `python3`

Project root resolution uses `payload.cwd` (skipping noise directories like `$HOME`), `payload.workspacePaths[0]`, `POSITRONIC_PROJECT_DIR`, and `~/.config/positronic/project`.

## Prerequisites

- `node >= 18`
- `python3 >= 3.10` with [`positronic-agent-interface`](https://github.com/ShingWong/positronic-agent-interface) installed
- Google Antigravity (`agy` CLI, Antigravity IDE, or Antigravity 2.0)

## Development

```bash
git clone https://github.com/ShingWong/positronic-agy-plugin.git
cd positronic-agy-plugin
git config core.hooksPath .githooks
npm install
npm run build
npm test
npm run validate
```

## Related repositories

- [`positronic-engram`](https://github.com/ShingWong/positronic-engram) — Core polytemporal `MemoryEngine` (`memeng`)
- [`positronic-agent-interface`](https://github.com/ShingWong/positronic-agent-interface) — Python agent interface (`positronic_ai`)
- [`positronic-opencode-plugin`](https://github.com/ShingWong/positronic-opencode-plugin) — OpenCode plugin adapter
- [`positronic-claude-code-plugin`](https://github.com/ShingWong/positronic-claude-code-plugin) — Claude Code plugin adapter

## License

Dual-licensed under **AGPL-3.0-or-later OR LicenseRef-Commercial**. See [LICENSE](LICENSE) and [CLA.md](CLA.md).
