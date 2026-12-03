<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# Implementation Plan — positronic-agy-plugin

This document specifies the architecture, component boundaries, lifecycle mapping, testing strategy, and release plan for `positronic-agy-plugin` (npm package `@shing.wong/positronic-agy-plugin`).

## 1. Goals and non-goals

### Goals

- Provide a native Google Antigravity (AGY) plugin that works across Antigravity CLI (`agy`), Antigravity IDE, and Antigravity 2.0.
- Match the operational guarantees and command surface of `positronic-opencode-plugin` and `positronic-claude-code-plugin`.
- Delegate 100% of memory logic to `positronic_ai` (PAI) via a reliably resolved Python binary.
- Ship compiled TypeScript hook handlers and the `positronic` CLI wrapper in `@shing.wong/positronic-agy-plugin` with zero runtime npm dependencies.
- Pass `agy plugin validate` and Vitest unit/integration tests in CI.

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
| Slash commands | 12 JS-registered `/positronic:*` palette entries | `commands/*.md` | Curated `skills/<name>/SKILL.md` (5 skills) + CLI binary |
| Always-on rules | Manual user `AGENTS.md` | `SessionStart` compact reminder | Bundled `rules/AGENTS.md` + `SessionStart` brief |
| CLI wrapper | `dist/cli.js` (`positronic` bin) | Relies on PAI CLI | `dist/cli.js` (`positronic` bin, exact parity) |
| Runtime npm deps | `@opencode-ai/plugin`, `zod` | None | None (Node built-ins only) |

## 3. Target directory structure (after implementation)

```text
positronic-agy-plugin/
  plugin.json                   # Native AGY manifest at repo root (with assets/logo.svg)
  hooks.json                    # Root lifecycle hook definitions
  assets/
    logo.svg                    # Lightweight vector icon for plugin manifest
  rules/
    AGENTS.md                   # Bundled always-on Positronic-First rule
  skills/
    memory/SKILL.md             # Core semantic skill (recall, ask, query)
    positronic-recall/SKILL.md  # /positronic-recall
    positronic-ask/SKILL.md     # /positronic-ask
    positronic-consolidate/SKILL.md
    positronic-prune/SKILL.md
  src/
    cli.ts                      # Thin `positronic <verb>` -> `<python> -m positronic_ai`
    lib/
      pai.ts                    # Python binary resolution, spawnSync wrapper, JSON parsing
      project.ts                # Project root resolution + noise-dir guard
      state.ts                  # Per-conversation cursor & compaction watermark state
      transcript.ts             # Backward 8 KB chunk reader, AGY JSONL parser, 50 ms retry
      marker.ts                 # Consolidation marker composition + prune.log writer
      stdin.ts                  # Safe stdin JSON reader + valid AGY hook JSON output
    hooks/
      session-start.ts          # SessionStart hook handler
      pre-invocation.ts         # PreInvocation hook handler (spawns detached compaction)
      stop.ts                   # Stop hook handler
      compact-worker.ts         # Detached background prune + consolidation worker
  tests/
    pai.test.ts                 # Python resolution order & PAI wrapper tests
    cli.test.ts                 # CLI forwarding tests
    project.test.ts             # Project root resolution & noise-dir guard tests
    state.test.ts               # Prompt dedup & post-compaction watermark tests
    transcript.test.ts          # Backward 8 KB reader, partial JSON & 50 ms retry tests
    marker.test.ts              # Consolidation marker composition & prune.log tests
    hooks.test.ts               # End-to-end hook stdin/stdout contract tests
  docs/
    implementation-plan.md      # This plan
    commands.md                 # User command and skill reference
  install.sh                    # Global (~/.gemini/config/plugins/positronic) & workspace installer
```

## 4. Runtime design and lifecycle hooks (`hooks.json`)

All hooks run via Node (`node ./dist/hooks/<name>.js`), execute with working directory equal to `PLUGIN_ROOT`, receive camelCase JSON on `stdin`, and must always print valid JSON on `stdout` and exit `0`.

### 4.1 Python binary resolution (`src/lib/pai.ts`)

Antigravity GUI and IDE sessions launched from desktop environments may not inherit a user shell's virtual environment or `PATH`. Every CLI and hook invocation resolves Python in strict priority order:

1. `process.env.POSITRONIC_PYTHON` (when set and non-empty)
2. `~/.local/share/positronic/venv/bin/python3` (when present and executable)
3. `python3` (system default fallback)

### 4.2 Project root resolution (`src/lib/project.ts`)

Every hook resolves the project directory for PAI's `cwd` in strict priority order:

1. `payload.cwd` (if non-empty and not a noise directory like `$HOME` when `workspacePaths` offers a project directory)
2. `payload.workspacePaths[0]` (first workspace path from AGY)
3. `process.env.POSITRONIC_PROJECT_DIR` (explicit single-project override)
4. `~/.config/positronic/project` (first non-empty, non-comment absolute path line)
5. Fallback to `payload.cwd` if no better directory exists

A project without `.positronic/` must not silently borrow another project's brain.

### 4.3 Per-conversation state & compaction deduplication (`src/lib/state.ts`)

State is stored per conversation under `${PLUGIN_DATA:-~/.cache/positronic/agy}/state/<sha256(conversationId)>.json` with atomic write-and-rename. It tracks:

- `lastUserPromptHash`: SHA-256 of the last ingested `lastUserInput` (prevents duplicate ingests across multi-tool invocations within one turn).
- `lastAssistantStepIndex` and `lastAssistantHash`: cursor for the latest ingested assistant response from `transcriptPath`.
- `maxInitialNumSteps`: high-water mark of `initialNumSteps` observed in the current pre-compaction segment.
- `compactionHandled`: checkpoint ID (`compactionCount` / watermark string) recorded when a step-drop boundary is detected.

When a step drop occurs (`initialNumSteps < maxInitialNumSteps` above the drop threshold) and does not match an already-handled checkpoint:

1. Mark `compactionHandled` for this boundary and increment the compaction epoch.
2. Reset the baseline `maxInitialNumSteps = initialNumSteps` immediately so subsequent turns in the compacted session climb from the new baseline and do not re-trigger injection.
3. Return a signal so `PreInvocation` emits the post-compaction recall-first `injectSteps` reminder **exactly once per compaction event**.

### 4.4 `SessionStart` (`dist/hooks/session-start.js`)

- **Trigger**: Fires once when a new AGY conversation begins.
- **Behavior**:
  1. Resolve the project root from `payload.cwd` / `payload.workspacePaths`.
  2. Call `<python> -m positronic_ai wake --json` (5-second timeout).
  3. If wake returns a brief, emit AGY `injectSteps` containing one `systemMessage`.
  4. If the brain is not initialized or PAI is unavailable, return `{}` silently.
- **Read-only invariant**: `SessionStart` never calls `ingest`, so injected wake text cannot loop back into stored memory.

### 4.5 `PreInvocation` (`dist/hooks/pre-invocation.js`) — non-blocking compaction

- **Trigger**: Fires before every model call within a turn.
- **Input fields used**: `conversationId`, `invocationNum`, `initialNumSteps`, `lastUserInput`, `cwd`, `workspacePaths`.
- **Behavior**:
  1. If `lastUserInput` is non-empty and its hash differs from `state.lastUserPromptHash`, slice to 4000 characters and ingest with `--arousal 0.5 --dedup --role user`.
  2. Check for a step-drop compaction boundary via `state.ts`.
  3. **Non-blocking compaction**: Never run `positronic_ai prune` or marker generation synchronously in `PreInvocation`. Instead, spawn the detached worker `dist/hooks/compact-worker.js` with `{ detached: true, stdio: "ignore" }` and call `.unref()`, logging output to `~/.cache/positronic/prune.log`.
  4. Immediately emit the one-time post-compaction recall-first reminder via `injectSteps` (`systemMessage`), persist the reset baseline and `compactionHandled` watermark, and exit `0`.

### 4.6 Defensive transcript reading (`src/lib/transcript.ts`) & `Stop` (`dist/hooks/stop.js`)

Live AGY transcripts (`transcript.jsonl`) record steps as JSONL objects with `step_index`, `source`, `type`, `status`, and `content`:
- Final assistant replies have `type: "PLANNER_RESPONSE"` (and `source: "MODEL"`) with a non-empty string `content`.
- Tool results (`type: "GENERIC"`) and thinking-only tool calls (`tool_calls` without `content`) must be skipped.
- Generic fallback records (`role: "assistant"`) are also supported for cross-surface compatibility.

Reading strategy in `src/lib/transcript.ts`:
1. Read from the tail of `transcriptPath` in backward chunks (~8 KB per read) using file descriptor positional reads (`fs.readSync`) so large transcripts never load completely into memory.
2. Gracefully ignore incomplete or trailing partial JSON lines caused by concurrent writes.
3. If no newer assistant message (compared against `lastAssistantStepIndex` / `lastAssistantHash`) is found on the first pass, wait **50 ms** and retry **once** to handle flush latency before returning `null`.
4. `Stop` slices extracted assistant text to 4000 characters and calls `positronic_ai ingest ... --arousal 0.5 --dedup --role assistant`. If retry still yields no message on a normal `NO_TOOL_CALL` stop, fall back to `positronic_ai consolidate "turn boundary" --arousal 0.2`. Always return `{}`.

### 4.7 Compaction and pruning strategy

Because Antigravity does not currently expose a `PreCompact` hook:

1. **Non-blocking step-drop compaction** in `PreInvocation` spawns detached `compact-worker.js`, which runs `positronic_ai prune --json` + a content-carrying consolidation marker composed from up to 4 recent anchors and 8 recent objects (logging to `~/.cache/positronic/prune.log`).
2. **Explicit skills** (`/positronic-prune` and `/positronic-consolidate`) let the user or agent compact on demand.
3. **PAI counter fallback** (`positronic config consolidate_every 300`, `positronic config prune_every 1000`) remains documented as an opt-in fallback.

## 5. Skill catalog budget & CLI delegation

To avoid inflating the model's skill catalog on every turn, only 5 curated skills ship with the plugin:

- `skills/memory/SKILL.md`: Core semantic memory skill (`recall`, `recall --consolidation only`, `ask`, `query`).
- Dedicated slash-command skills for high-frequency actions:
  - `skills/positronic-recall/SKILL.md`
  - `skills/positronic-ask/SKILL.md`
  - `skills/positronic-consolidate/SKILL.md`
  - `skills/positronic-prune/SKILL.md`

Setup and administrative verbs (`init`, `info`, `stats`, `config`, `query`, `brain-test`, `llm-stat`, `llm-setup`, `update`, `delete`) are delegated to the bundled `positronic <verb>` CLI binary (`dist/cli.js`).

## 6. Installation modes (`install.sh` and npm)

1. **Root manifest (`plugin.json`)**: Kept at the repository root so `agy plugin install` works directly from the git URL. Published npm tarballs exclude contributor `AGENTS.md` via `.npmignore`, so packaged installs pass `agy plugin validate . --strict`.
2. **Git / one-line installer (`install.sh`)**:
   - `--global` (default): clones/updates to `~/.local/share/positronic/positronic-agy-plugin`, runs `npm install && npm run build`, checks/installs `positronic-agent-interface`, and links into `~/.gemini/config/plugins/positronic`.
   - `--project`: links into `.agents/plugins/positronic` in the current project.
3. **npm package (`@shing.wong/positronic-agy-plugin`)**:
   - Ships `plugin.json`, `hooks.json`, `assets/logo.svg`, `rules/`, `skills/`, `dist/`, `docs/`, `install.sh`, `README.md`, `LICENSE`, and `CLA.md`.

## 7. Phased implementation roadmap

### Phase 1 — Core utilities & CLI wrapper (in progress)
- Add `assets/logo.svg` and wire `"logo": "assets/logo.svg"` in `plugin.json`.
- Install dev dependencies (`npm install`) and commit `package-lock.json`.
- Enable `push`/`pull_request` triggers in `.github/workflows/ci.yml`.
- Implement `src/cli.ts`, `src/lib/pai.ts`, `src/lib/project.ts`, `src/lib/stdin.ts`, `src/lib/state.ts`, `src/lib/transcript.ts`, `src/lib/marker.ts`.
- Add Vitest unit tests covering Python path resolution, CLI forwarding, project root resolution, post-compaction watermark deduplication, backward 8 KB transcript reading + partial-line handling + 50 ms retry, and marker composition.

### Phase 2 — AGY lifecycle hooks
- Implement `src/hooks/session-start.ts`, `src/hooks/pre-invocation.ts`, `src/hooks/stop.ts`, and `src/hooks/compact-worker.ts`.
- Add root `hooks.json` wiring `SessionStart`, `PreInvocation`, and `Stop` to `node ./dist/hooks/*.js`.
- Add Vitest hook-contract tests feeding realistic AGY camelCase stdin payloads and asserting valid JSON stdout, detached compaction spawn, once-per-compaction `injectSteps` dedup, 4000-char cap, and fail-open exit 0.

### Phase 3 — Curated skills, docs, and installer
- Author `skills/memory/SKILL.md` plus `positronic-recall`, `positronic-ask`, `positronic-consolidate`, and `positronic-prune`.
- Write `docs/commands.md` and `install.sh`.
- Run `agy plugin validate .` and live end-to-end verification in an AGY session against a temporary test brain.

### Phase 4 — Release & npm trusted publishing (`v0.1.0`)
- Confirm `SURE_SECURITY_TOKEN` and `.github/workflows/ci-gate.yml` (`ShingWong/sure-ci-gate`) pass green on `main`.
- Configure npm trusted publishing once (operator with 2FA):
  ```bash
  npm trust github @shing.wong/positronic-agy-plugin \
    --file publish.yml \
    --repo ShingWong/positronic-agy-plugin \
    --allow-publish --allow-stage-publish
  ```
- Tag and push `v0.1.0` to trigger `.github/workflows/publish.yml` (creates GitHub release and runs `npm stage publish --provenance --access public --tag latest`).
- Approve the staged npm release (`npm stage approve <stage-id>`).
