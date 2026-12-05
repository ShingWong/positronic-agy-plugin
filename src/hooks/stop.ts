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

import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type PaiRunOptions, type PaiRunResult, runPai, truncateForIngest } from "../lib/pai.js";
import { type ProjectRootOptions, readBrainConfig, resolveProjectRoot } from "../lib/project.js";
import {
  type StateDirOptions,
  loadConversationState,
  saveConversationState,
} from "../lib/state.js";
import { type AgyHookPayload, readStdinJson, writeHookOutput } from "../lib/stdin.js";
import {
  type AssistantTranscriptMessage,
  type TranscriptRetryOptions,
  readLatestAssistantWithRetry,
} from "../lib/transcript.js";

const STOP_INGEST_TIMEOUT_MS = 8000;
const SKIP_TERMINATION_REASONS = new Set(["USER_CANCELED", "ERROR"]);

export interface StopDeps {
  runCommand?: (args: string[], opts?: PaiRunOptions) => PaiRunResult;
  readTranscript?: (
    transcriptPath: string | undefined,
    opts?: TranscriptRetryOptions,
  ) => Promise<AssistantTranscriptMessage | null>;
  projectOpts?: ProjectRootOptions;
  paiOpts?: PaiRunOptions;
  stateOpts?: StateDirOptions & { stateDir?: string };
  transcriptOpts?: TranscriptRetryOptions;
}

/**
 * Handle AGY `Stop`:
 * 1. Read the latest assistant message from `transcriptPath` (backward 8 KB chunks,
 *    partial JSON tolerance, single 50 ms flush retry).
 * 2. Ingest assistant response (role=assistant, 4000-char cap) and persist cursor.
 * 3. Fall back to `consolidate "turn boundary"` when no assistant message is present
 *    on normal turn completion (`NO_TOOL_CALL`).
 * Always returns `{}` so Antigravity is never forced to continue.
 */
export async function handleStop(
  payload: AgyHookPayload | null,
  deps: StopDeps = {},
): Promise<Record<string, unknown>> {
  if (!payload) {
    return {};
  }

  const reason = payload.terminationReason?.trim() ?? "";
  if (reason && SKIP_TERMINATION_REASONS.has(reason)) {
    return {};
  }

  const projectRoot = resolveProjectRoot(
    { cwd: payload.cwd, workspacePaths: payload.workspacePaths },
    deps.projectOpts,
  );
  if (!projectRoot) {
    return {};
  }

  const brainCfg = readBrainConfig(projectRoot);
  if (brainCfg?.live === false) {
    return {};
  }

  const conversationId = payload.conversationId?.trim() || `default:${projectRoot}`;
  const state = loadConversationState(conversationId, deps.stateOpts);
  const readLatest = deps.readTranscript ?? readLatestAssistantWithRetry;
  const execCommand = deps.runCommand ?? runPai;

  const latest = await readLatest(payload.transcriptPath, {
    ...deps.transcriptOpts,
    afterStepIndex: state.lastAssistantStepIndex,
    excludeHash: state.lastAssistantHash,
  });

  if (latest) {
    const sliced = truncateForIngest(latest.text);
    const res = execCommand(["ingest", `--text=${sliced}`, "--arousal", "0.5", "--dedup", "--role", "assistant"], {
      ...deps.paiOpts,
      cwd: projectRoot,
      timeoutMs: deps.paiOpts?.timeoutMs ?? STOP_INGEST_TIMEOUT_MS,
    });

    if (res.ok) {
      if (latest.stepIndex !== undefined) {
        state.lastAssistantStepIndex = latest.stepIndex;
      }
      state.lastAssistantHash = latest.hash;
      saveConversationState(state, deps.stateOpts);
    }
    return {};
  }

  if (!reason || reason === "NO_TOOL_CALL") {
    execCommand(["consolidate", "turn boundary", "--arousal", "0.2"], {
      ...deps.paiOpts,
      cwd: projectRoot,
      timeoutMs: deps.paiOpts?.timeoutMs ?? STOP_INGEST_TIMEOUT_MS,
    });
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
  (async () => {
    try {
      const payload = readStdinJson();
      const out = await handleStop(payload);
      writeHookOutput(out);
    } catch {
      writeHookOutput({});
    }
    process.exit(0);
  })();
}
