// =====================================================================
// Project Positronic — Polytemporal Cognitive Engram Memory Substrate
// Copyright (C) 2026 Shing Wong. All Rights Reserved.
// =====================================================================
// This program is DUAL-LICENSED. You may redistribute and/or modify it
// under the terms of the GNU Affero General Public License as published by the
// Free Software Foundation, either version 3 of the License, or (at your
// option) any later version.
//
// Alternatively, commercial entities, multi-tenant instances, and Managed
// Service Providers (MSPs) may utilize this program under a separate,
// proprietary Commercial License Waiver issued directly by the copyright
// holder, completely exempt from the network-use copyleft restrictions of
// the AGPLv3 Section 13.
//
// This program is distributed in the hope that it will be useful, but
// WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
// Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program. If not, see <https://gnu.org>.
// =====================================================================

import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type PaiRunOptions, type PaiRunResult, runPai, truncateForIngest } from "../lib/pai.js";
import { type ProjectRootOptions, readBrainConfig, resolveProjectRoot } from "../lib/project.js";
import {
  type StateDirOptions,
  checkAndRecordCompaction,
  checkAndRecordUserPrompt,
  loadConversationState,
  saveConversationState,
} from "../lib/state.js";
import { type AgyHookPayload, readStdinJson, writeHookOutput } from "../lib/stdin.js";

const PRE_INVOCATION_INGEST_TIMEOUT_MS = 8000;

export const POST_COMPACTION_REMINDER =
  "Memory rule (post-compaction): conversation context was compacted. Query the positronic brain first " +
  "(python3 -m positronic_ai recall \"<topic>\" --consolidation only --json, recall \"<topic>\" --json, " +
  "or ask \"<object>\" --json) before re-deriving project context from files.";

export interface DetachCompactionRequest {
  cwd: string;
  conversationId: string;
  logPath?: string;
}

export interface PreInvocationDeps {
  runCommand?: (args: string[], opts?: PaiRunOptions) => PaiRunResult;
  spawnCompaction?: (req: DetachCompactionRequest) => void;
  projectOpts?: ProjectRootOptions;
  paiOpts?: PaiRunOptions;
  stateOpts?: StateDirOptions & { stateDir?: string };
  logPath?: string;
}

/**
 * Spawn the detached background compaction worker (`dist/hooks/compact-worker.js`)
 * without blocking model invocation latency.
 */
export function spawnDetachedCompaction(req: DetachCompactionRequest): void {
  try {
    const workerUrl = new URL("./compact-worker.js", import.meta.url);
    const workerPath = fileURLToPath(workerUrl);
    if (!existsSync(workerPath)) {
      return;
    }

    const args = [workerPath, "--cwd", req.cwd, "--conversation-id", req.conversationId];
    if (req.logPath) {
      args.push("--log-path", req.logPath);
    }

    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: "ignore",
      env: process.env,
    });
    child.unref();
  } catch {
    // Detached worker failures must never block Antigravity model invocations.
  }
}

/**
 * Handle AGY `PreInvocation`:
 * 1. Deduplicate and ingest `lastUserInput` (role=user, 4000-char cap).
 * 2. Detect step-drop compaction boundaries; when detected, spawn detached
 *    background prune/consolidation and emit a one-time post-compaction reminder
 *    via `injectSteps`, resetting the step baseline immediately.
 */
export function handlePreInvocation(
  payload: AgyHookPayload | null,
  deps: PreInvocationDeps = {},
): Record<string, unknown> {
  if (!payload) {
    return {};
  }

  const projectRoot = resolveProjectRoot(
    { cwd: payload.cwd, workspacePaths: payload.workspacePaths },
    deps.projectOpts,
  );
  const brainCfg = readBrainConfig(projectRoot);
  if (brainCfg?.live === false) {
    return {};
  }

  const conversationId =
    payload.conversationId?.trim() || (projectRoot ? `default:${projectRoot}` : "default");
  const state = loadConversationState(conversationId, deps.stateOpts);
  let stateDirty = false;

  const execCommand = deps.runCommand ?? runPai;
  const allowUserCapture = brainCfg === null || brainCfg.capture_user === true;
  if (allowUserCapture && projectRoot) {
    const prevPromptHash = state.lastUserPromptHash;
    const promptCheck = checkAndRecordUserPrompt(state, payload.lastUserInput);
    if (promptCheck.shouldIngest) {
      const sliced = truncateForIngest(promptCheck.text);
      const res = execCommand(["ingest", `--text=${sliced}`, "--arousal", "0.5", "--dedup", "--role", "user"], {
        ...deps.paiOpts,
        cwd: projectRoot,
        timeoutMs: deps.paiOpts?.timeoutMs ?? PRE_INVOCATION_INGEST_TIMEOUT_MS,
      });
      if (res.ok) {
        stateDirty = true;
      } else {
        state.lastUserPromptHash = prevPromptHash;
      }
    }
  }

  const prevMax = state.maxInitialNumSteps;
  const compaction = checkAndRecordCompaction(state, payload.initialNumSteps);
  if (state.maxInitialNumSteps !== prevMax || compaction.detected) {
    stateDirty = true;
  }

  if (stateDirty) {
    saveConversationState(state, deps.stateOpts);
  }

  if (compaction.detected) {
    if (projectRoot) {
      const triggerCompaction = deps.spawnCompaction ?? spawnDetachedCompaction;
      triggerCompaction({
        cwd: projectRoot,
        conversationId,
        logPath: deps.logPath,
      });
    }

    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: POST_COMPACTION_REMINDER,
          },
        },
      ],
    };
  }

  return {};
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  try {
    const payload = readStdinJson();
    const out = handlePreInvocation(payload);
    writeHookOutput(out);
  } catch {
    writeHookOutput({});
  }
  process.exit(0);
}
