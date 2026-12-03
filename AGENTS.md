<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# AGENTS.md — positronic-agy-plugin

Native Google Antigravity (AGY) plugin and npm CLI wrapper for Project Positronic.

## Writing style

Write in plain work English. Use short sentences. Avoid lab shorthand and clipped phrases. Explain each result in one calm line.

## Architecture: thin adapter over PAI

This repository is a **thin adapter** over the Python package `positronic_ai` (`positronic-agent-interface`).

- Every command and lifecycle hook delegates to `python3 -m positronic_ai <verb>`.
- Do not import `memeng`, open SQLite databases directly, or parse `.positronic/config.json` in TypeScript.
- **No MCP anywhere.** Antigravity supports MCP servers, but Positronic explicitly does not use MCP. Use native AGY `hooks.json`, `rules/AGENTS.md`, `skills/*/SKILL.md`, and the `positronic` CLI wrapper instead.
- All hook scripts must fail open: catch errors, return valid empty JSON (`{}`) on stdout, and exit 0 so Antigravity is never blocked.

## Repository layout

```text
positronic-agy-plugin/
  plugin.json                 # Native AGY plugin manifest (root required)
  hooks.json                  # AGY lifecycle hooks (root required; added in implementation)
  rules/AGENTS.md             # Always-on Positronic-First rule bundled with the plugin
  skills/<name>/SKILL.md      # Slash-invocable and model-discoverable skills
  src/                        # TypeScript source: CLI wrapper + hook handlers
  dist/                       # Compiled JS output (gitignored, built on npm prepack)
  tests/                      # Vitest unit and hook-contract tests
  docs/implementation-plan.md # Architecture and phased implementation plan
  install.sh                  # One-line installer for AGY global or workspace plugins
  .githooks/                  # PII firewall hooks (enable via core.hooksPath)
  .github/workflows/          # CI and OIDC npm trusted publishing workflows
  package.json                # npm package @shing.wong/positronic-agy-plugin
  LICENSE  CLA.md  README.md  AGENTS.md
```

## AGY plugin rules

- `plugin.json` must contain only documented AGY top-level fields (`name`, `displayName`, `version`, `description`, `author`, `homepage`, `repository`, `suggestedPrompts`, `logo`, `disabled`). Unknown fields are ignored.
- `hooks.json` must live at the plugin root (not inside `hooks/hooks.json`).
- AGY hook stdin and stdout JSON payloads use **camelCase** keys (`conversationId`, `workspacePaths`, `transcriptPath`, `lastUserInput`, `hookEventName`, `cwd`).
- Command hooks execute with their working directory set to the plugin root and receive `PLUGIN_ROOT` and `PLUGIN_DATA` environment variables.
- Validate the plugin bundle before every commit or release with:

```bash
agy plugin validate .
```

Note: `agy plugin validate` emits one expected warning in the source checkout because contributor-facing `AGENTS.md` sits at the repo root while plugin rules live in `rules/AGENTS.md`. Published npm packages exclude root `AGENTS.md` via `.npmignore`, so packaged installs pass `--strict`.

## Positronic first (mandatory)

Query the brain before reading the filesystem, answering project history questions, editing files, or resuming work. Follow `POSITRONIC-FIRST.md` at the umbrella workspace root (`../POSITRONIC-FIRST.md`):

```bash
python3 -m positronic_ai recall "<topic>" --json
python3 -m positronic_ai recall "<topic>" --consolidation only --json
python3 -m positronic_ai ask "<object>" --json
```

If recall returns nothing relevant, re-derive from files normally. When citing a recalled decision, name its `tau`. This rule binds the main agent and every subagent.

## Test and measurement hygiene (mandatory)

Follow `TEST_HYGIENE.md` at the umbrella workspace root (`../TEST_HYGIENE.md`) for all measurements and benchmarks:

- Never store measurement outputs in `/tmp`.
- Record provenance (`meta.json`, commit, host, knobs) for every measurement run.
- Commit small reports only. Never commit brains, `*.db`, or temporary roots.

## PII firewall, leak gate, and licensing

- `.positronic/` and `*.db` are blocked in `.gitignore`, `.npmignore`, and `.githooks/`.
- Enable local git hooks once per clone: `git config core.hooksPath .githooks`.
- GitHub Actions runs [ci-gate.yml](.github/workflows/ci-gate.yml) via `ShingWong/sure-ci-gate` (pinned by commit SHA with `history: true`) on every push and pull request to check for secrets, internal hostnames, private paths, and private denylist terms.
- Never put workstation paths, internal hostnames, or personal emails in code, docs, test fixtures, or git commit metadata. Use a GitHub noreply address in git config for commits in this repo.
- Every `.ts`, `.js`, and `.sh` file must carry the dual-license header (`AGPL-3.0-or-later OR LicenseRef-Commercial`, Copyright (C) 2026 Shing Wong).

## Commands

```bash
npm run build                 # Compile TypeScript (src/ -> dist/)
npm test                      # Run Vitest test suite
npm run validate              # Run agy plugin validate .
```
