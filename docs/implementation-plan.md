<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# Implementation Plan — positronic-agy-plugin

This document specifies the architecture, component boundaries, lifecycle mapping, testing strategy, and release plan for `positronic-agy-plugin` (npm package `@shing.wong/positronic-agy-plugin`).

## 1. Goals and non-goals

### Goals

- Provide a native Google Antigravity (AGY) plugin that works across Antigravity CLI (`agy`), Antigravity IDE, and Antigravity 2.0.
- Match the operational guarantees and command surface of `positronic-opencode-plugin` and `positronic-claude-code-plugin`.
- Delegate 100% of memory logic to `python3 -m positronic_ai <verb>` (PAI).
- Ship compiled TypeScript hook handlers and the `positronic` CLI wrapper in `@shing.wong/positronic-agy-plugin` with zero runtime npm dependencies.
- Pass `agy plugin validate . --strict` and Vitest unit/integration tests in CI.

### Non-goals

- No MCP server (`mcp_config.json` will not be added).
- No direct SQLite, `memeng`, or `.positronic/config.json` parsing inside TypeScript.
- No automatic background model downloads or hidden network calls inside hooks.

## 2. Architecture comparison (OpenCode vs. Claude Code vs. Antigravity)

| Aspect | `positronic-opencode-plugin` | `positronic-claude-code-plugin` | `positronic-agy-plugin` |
| --- | --- | --- | --- |
| Plugin discovery | `opencode.jsonc` JS module (`dist/index.js`) | `.claude-plugin/plugin.json` | Root `plugin.json` (AGY native) |
| Lifecycle hooks | In-process JS event handlers (`chat.message`, `session.compacted`) | `hooks/hooks.json` -> Bash scripts | Root `hooks.json` -> `node ./dist/hooks/*.js` |
| Hook payload casing | JS objects | snake_case JSON stdin | **camelCase** JSON stdin/stdout |
| Slash commands | 12 JS-registered `/positronic:*` palette entries | `commands/*.md` | `skills/<name>/SKILL.md` (AGY first-class slash commands) |
| Always-on rules | Manual user `AGENTS.md` | `SessionStart` compact reminder | Bundled `rules/AGENTS.md` + `SessionStart` brief |
| CLI wrapper | `dist/cli.js` (`positronic` bin) | Relies on PAI CLI | `dist/cli.js` (`positronic` bin, exact parity) |
| Runtime npm deps | `@opencode-ai/plugin`, `zod` | None | None (Node built-ins only) |

## 3. Target directory structure (after implementation)

```text
positronic-agy-plugin/
  plugin.json                   # Native AGY manifest (already scaffolded)
  hooks.json                    # Root lifecycle hook definitions
  rules/
    AGENTS.md                   # Bundled always-on Positronic-First rule (already scaffolded)
  skills/
    memory/SKILL.md             # Auto-discovered memory recall/ask/query skill
    positronic-init/SKILL.md    # /positronic-init
    positronic-info/SKILL.md    # /positronic-info
    positronic-stats/SKILL.md   # /positronic-stats
    positronic-config/SKILL.md  # /positronic-config
    positronic-query/SKILL.md   # /positronic-query
    positronic-recall/SKILL.md  # /positronic-recall
    positronic-ask/SKILL.md     # /positronic-ask
    positronic-prune/SKILL.md   # /positronic-prune
    positronic-consolidate/SKILL.md
    positronic-brain-test/SKILL.md
    positronic-llm-stat/SKILL.md
    positronic-llm-setup/SKILL.md
    positronic-update/SKILL.md
    positronic-delete/SKILL.md
  src/
    cli.ts                      # Thin `positronic <verb>` -> `python3 -m positronic_ai`
    lib/
      pai.ts                    # spawnSync wrapper, timeouts, JSON parsing, fail-open helpers
      project.ts                # Project root resolution + noise-dir guard
      state.ts                  # Per-conversation dedup state in PLUGIN_DATA / cache
      transcript.ts             # Read latest assistant message from AGY transcript.jsonl
      marker.ts                 # Content-carrying consolidation marker composition
      stdin.ts                  # Read stdin JSON safely + emit valid AGY hook JSON
    hooks/
      session-start.ts          # SessionStart hook handler
      pre-invocation.ts         # PreInvocation hook handler
      stop.ts                   # Stop hook handler
  tests/
    cli.test.ts                 # CLI forwarding tests
    project.test.ts             # Project root resolution & noise-dir guard tests
    transcript.test.ts          # Transcript JSONL extraction & 4000-char cap tests
    hooks.test.ts               # End-to-end hook stdin/stdout contract tests
    marker.test.ts              # Consolidation marker composition tests
  docs/
    implementation-plan.md      # This plan
    commands.md                 # User command and skill reference
  install.sh                    # Global (~/.gemini/config/plugins/positronic) & workspace installer
```

## 4. Hook lifecycle design (`hooks.json`)

All hooks run synchronously via Node (`node ./dist/hooks/<name>.js`), execute with working directory equal to `PLUGIN_ROOT`, receive camelCase JSON on `stdin`, and must always print valid JSON on `stdout` and exit `0`.

### 4.1 Project root resolution (`src/lib/project.ts`)

Every hook resolves the project directory for PAI's `cwd` in strict priority order:

1. `payload.cwd` (if non-empty and not a noise directory like `$HOME` when `workspacePaths` offers a project directory)
2. `payload.workspacePaths[0]` (first workspace path from AGY)
3. `process.env.POSITRONIC_PROJECT_DIR` (explicit single-project override)
4. `~/.config/positronic/project` (first non-empty, non-comment absolute path line)
5. Fallback to `payload.cwd` if no better directory exists

A project without `.positronic/` must not silently borrow another project's brain. PAI handles uninitialized directories cleanly with empty/unavailable responses.

### 4.2 `SessionStart` (`dist/hooks/session-start.js`)

- **Trigger**: Fires once when a new AGY conversation begins.
- **Behavior**:
  1. Resolve the project root from `payload.cwd` / `payload.workspacePaths`.
  2. Call `python3 -m positronic_ai wake --json` (short timeout, e.g. 5 seconds).
  3. If wake returns a brief, emit AGY `injectSteps` containing one `systemMessage`:
     ```json
     {
       "injectSteps": [
         {
           "systemMessage": {
             "systemMessage": "<concise wake brief>"
           }
         }
       ]
     }
     ```
  4. If the brain is not initialized or PAI is unavailable, return `{}` silently (do not pollute sessions that have not run `positronic init`).
- **Read-only invariant**: `SessionStart` never calls `ingest`, so injected wake text cannot loop back into stored memory.

### 4.3 `PreInvocation` (`dist/hooks/pre-invocation.js`)

- **Trigger**: Fires before every model call within a turn.
- **Input fields used**: `conversationId`, `invocationNum`, `initialNumSteps`, `lastUserInput`, `cwd`, `workspacePaths`.
- **Behavior**:
  1. Skip if `lastUserInput` is empty or whitespace.
  2. Load per-conversation cursor state from `${PLUGIN_DATA:-~/.cache/positronic/agy}/state/<conversationId>.json`.
  3. **User turn deduplication**: Because `PreInvocation` fires before each model step in a multi-tool turn, hash `(lastUserInput)` and compare against the last ingested prompt hash for this `conversationId`. Only ingest when the user prompt changes.
  4. Slice prompt to 4000 characters (matching `positronic-opencode-plugin`'s live-ingest cap) and call:
     `python3 -m positronic_ai ingest <text> --arousal 0.5 --dedup --role user`
  5. **Compaction detection (best-effort)**: Compare `initialNumSteps` against the previously recorded high-water mark for `conversationId`. If `initialNumSteps` drops sharply (indicating conversation compaction/truncation) and a compaction pass has not just run, trigger a background-safe `prune` + anchor/object consolidation marker (logging to `~/.cache/positronic/prune.log`), and optionally inject a one-time post-compaction brain-first reminder via `injectSteps`.
  6. Always return `{}` (or `{ "injectSteps": [...] }` on post-compaction reminder) with empty `terminationBehavior`.

### 4.4 `Stop` (`dist/hooks/stop.js`)

- **Trigger**: Fires when the agent execution loop ends.
- **Input fields used**: `conversationId`, `terminationReason`, `transcriptPath`, `continuationActive`, `cwd`, `workspacePaths`.
- **Behavior**:
  1. Skip if `terminationReason` is `USER_CANCELED` or `ERROR` with no new assistant output.
  2. Read `transcriptPath` (JSONL) from the tail and extract the latest assistant response text not yet recorded in the conversation cursor state.
  3. Slice to 4000 characters and call:
     `python3 -m positronic_ai ingest <text> --arousal 0.5 --dedup --role assistant`
  4. If no assistant message text is found on a normal `NO_TOOL_CALL` stop, fall back to:
     `python3 -m positronic_ai consolidate "turn boundary" --arousal 0.2`
  5. Persist the updated cursor state (last ingested line/id).
  6. Always return `{}` (never return `"decision": "continue"`).

### 4.5 Compaction and pruning strategy

Because Antigravity currently exposes `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, and `Stop` (no dedicated `PreCompact` hook yet):

1. **Step-drop compaction detection** in `PreInvocation` triggers `positronic_ai prune --json` + a content-carrying consolidation marker composed from up to 4 recent anchors and 8 recent objects (matching `positronic-opencode-plugin` and `positronic-claude-code-plugin`).
2. **Explicit skills** (`/positronic-prune` and `/positronic-consolidate`) let the user or agent compact on demand.
3. **PAI counter fallback** (`positronic config consolidate_every 300`, `positronic config prune_every 1000`) remains documented as an opt-in fallback for long sessions without compaction.

## 5. Skills and slash commands

In Antigravity, every directory under `skills/<name>/SKILL.md` is both semantically discoverable by the agent and invocable as `/<name>` in chat.

- `skills/memory/SKILL.md`: General Positronic-First retrieval workflow (`recall`, `recall --consolidation only`, `ask`, `query`).
- Flat verb skills mirroring `positronic-opencode-plugin`:
  - `positronic-init`, `positronic-info`, `positronic-stats`, `positronic-config`
  - `positronic-recall`, `positronic-ask`, `positronic-query`
  - `positronic-prune`, `positronic-consolidate`, `positronic-brain-test`
  - `positronic-llm-stat`, `positronic-llm-setup`, `positronic-update`, `positronic-delete`
- Each `SKILL.md` stays concise, uses lowercase hyphenated `name`, provides a clear third-person `description`, and delegates to `python3 -m positronic_ai <verb>` (or `positronic <verb>`).

## 6. Installation modes (`install.sh` and npm)

1. **Git / one-line installer (`install.sh`)**:
   - `--global` (default): clones/updates to `~/.local/share/positronic/positronic-agy-plugin`, runs `npm install && npm run build`, installs/checks `positronic-agent-interface`, and links into `~/.gemini/config/plugins/positronic`.
   - `--project`: links or registers into `.agents/plugins/positronic` in the current project.
   - Runs `agy plugin validate` and `node dist/cli.js info --json` to verify setup.
2. **npm package (`@shing.wong/positronic-agy-plugin`)**:
   - Ships prebuilt `dist/`, `plugin.json`, `hooks.json`, `rules/`, `skills/`, `docs/`, `install.sh`, `README.md`, `LICENSE`, and `CLA.md`.
   - Provides the `positronic` CLI binary (`dist/cli.js`) with exact parity to `positronic-opencode-plugin`.

## 7. Phased implementation roadmap

### Phase 1 — Core utilities & CLI wrapper
- Install dev dependencies (`npm install`) and commit `package-lock.json`.
- Enable `push`/`pull_request` triggers in `.github/workflows/ci.yml`.
- Implement `src/cli.ts`, `src/lib/pai.ts`, `src/lib/project.ts`, `src/lib/stdin.ts`, `src/lib/state.ts`, `src/lib/transcript.ts`, `src/lib/marker.ts`.
- Add unit tests for CLI forwarding, project root resolution, transcript parsing, and marker composition.

### Phase 2 — AGY lifecycle hooks
- Implement `src/hooks/session-start.ts`, `src/hooks/pre-invocation.ts`, and `src/hooks/stop.ts`.
- Add root `hooks.json` wiring `SessionStart`, `PreInvocation`, and `Stop` to `node ./dist/hooks/*.js`.
- Add Vitest hook-contract tests feeding realistic AGY camelCase stdin payloads and asserting valid JSON stdout, dedup behavior, 4000-char cap, and fail-open exit 0.

### Phase 3 — Skills, docs, and installer
- Author `skills/memory/SKILL.md` and the flat `skills/positronic-*/SKILL.md` skills.
- Write `docs/commands.md` and `install.sh`.
- Run `agy plugin validate . --strict` and live end-to-end verification in an AGY session against a temporary test brain.

### Phase 4 — Release & npm trusted publishing (`v0.1.0`)
- Configure the `SURE_SECURITY_TOKEN` secret on `ShingWong/positronic-agy-plugin` so `.github/workflows/ci-gate.yml` (`ShingWong/sure-ci-gate`, pinned SHA with `history: true`) runs the full private denylist check alongside the public structural leak rules.
- Configure npm trusted publishing once (operator with 2FA):
  ```bash
  npm trust github @shing.wong/positronic-agy-plugin \
    --file publish.yml \
    --repo ShingWong/positronic-agy-plugin \
    --allow-publish --allow-stage-publish
  ```
- Tag and push `v0.1.0` to trigger `.github/workflows/publish.yml` (creates GitHub release and runs `npm stage publish --provenance --access public --tag latest`).
- Approve the staged npm release (`npm stage approve <stage-id>`).

## 8. Open items to confirm during Phase 1

- Inspect live AGY `transcript.jsonl` record shapes across `agy` CLI, IDE, and App so `src/lib/transcript.ts` handles all assistant message formats cleanly.
- Confirm whether to keep `plugin.json` at the repository root (allowing direct `agy plugin install` from the repo URL, with root `AGENTS.md` excluded from npm tarballs via `.npmignore`) or move the plugin bundle into a `plugin/` subfolder so `agy plugin validate ./plugin --strict` passes with zero warnings in the source checkout too.
- Confirm whether to add an `assets/logo.svg` icon for `plugin.json` (flagged as an informational note by `agy plugin validate`).
- Confirm whether to ship a single `positronic` skill with subcommand guidance or individual `positronic-*` skills for slash-command ergonomics (check skill budget and UX).
