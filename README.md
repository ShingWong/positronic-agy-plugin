# Positronic — Memory for Google Antigravity (AGY)

### Federated, polytemporal, tensor-grounded memory that outlives the session

[![License: AGPL-3.0-or-later OR LicenseRef-Commercial](https://img.shields.io/badge/License-AGPL--3.0--or--later%20OR%20LicenseRef--Commercial-blue.svg)](LICENSE)
[![SQLite Powered](https://img.shields.io/badge/Storage-SQLite-lightgrey)]()
[![Local First](https://img.shields.io/badge/Local--First-success)]()

Positronic gives Google Antigravity agents a local memory that persists across sessions, weeks, and projects.

This repository is a native Antigravity plugin (`plugin.json`, `hooks.json`, `rules/AGENTS.md`, `skills/`) and npm package (`@shing.wong/positronic-agy-plugin`). It is a thin adapter that delegates every memory operation to `positronic_ai` (`positronic-agent-interface`) over local SQLite brains stored in `.positronic/brains/<name>/memory.db`.

> **Status:** Scaffolding and architecture planning phase. See [docs/implementation-plan.md](docs/implementation-plan.md) for the complete design and build roadmap.

## Design principles

- **Thin adapter over PAI** — Every hook, skill, and CLI command delegates to `python3 -m positronic_ai <verb>`. No direct database access and no duplicated engine logic.
- **Native Antigravity bundle** — Uses AGY lifecycle hooks (`SessionStart`, `PreInvocation`, `Stop`), always-on rules (`rules/AGENTS.md`), and slash-invocable skills (`skills/*/SKILL.md`).
- **No MCP** — Follows Project Positronic architecture by using shell hooks, skills, and CLI delegation instead of an MCP server.
- **Local-first and auditable** — Tier 1 lexical recall (FTS5) works with zero model setup. All memory state stays in local SQLite tables.
- **PII firewall** — Local brain state (`.positronic/`, `*.db`) is gitignored and excluded from npm packages.

## Planned capabilities

- **Automatic lifecycle memory**:
  - `SessionStart`: wakes the local project brain and injects a startup brief.
  - `PreInvocation`: captures new user prompts into the live brain (deduplicated per turn).
  - `Stop`: captures the assistant's final response from the session transcript (capped at 4000 characters) or records a turn boundary.
  - Compaction / pruning support via compaction detection, explicit skills, and PAI counters.
- **Bundled always-on rule**: `rules/AGENTS.md` instructs Antigravity to query the brain before re-deriving project context from files.
- **Skills and slash commands**: exposes Positronic verbs (`recall`, `ask`, `query`, `init`, `info`, `stats`, `config`, `prune`, `consolidate`, `brain-test`, `llm-stat`, `llm-setup`, `update`, `delete`) as AGY skills.
- **CLI wrapper**: ships the `positronic` bin (`dist/cli.js`) forwarding all verbs to `python3 -m positronic_ai`.

## Prerequisites

- `node >= 18`
- `python3 >= 3.10` with [`positronic-agent-interface`](https://github.com/ShingWong/positronic-agent-interface) installed (`python3 -m positronic_ai info --json`)
- Google Antigravity (`agy` CLI, Antigravity IDE, or Antigravity 2.0)

## Development setup

```bash
git clone https://github.com/ShingWong/positronic-agy-plugin.git
cd positronic-agy-plugin
git config core.hooksPath .githooks
agy plugin validate .
```

## Related repositories

- [`positronic-engram`](https://github.com/ShingWong/positronic-engram) — Core polytemporal `MemoryEngine` (`memeng`)
- [`positronic-agent-interface`](https://github.com/ShingWong/positronic-agent-interface) — Python agent interface (`positronic_ai`)
- [`positronic-opencode-plugin`](https://github.com/ShingWong/positronic-opencode-plugin) — OpenCode plugin adapter
- [`positronic-claude-code-plugin`](https://github.com/ShingWong/positronic-claude-code-plugin) — Claude Code plugin adapter

## License

Dual-licensed under **AGPL-3.0-or-later OR LicenseRef-Commercial**. See [LICENSE](LICENSE) and [CLA.md](CLA.md).
