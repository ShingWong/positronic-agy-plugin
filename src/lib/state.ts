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

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_COMPACTION_MIN_DROP = 2;

export interface ConversationState {
  conversationId: string;
  lastUserPromptHash?: string;
  lastAssistantStepIndex?: number;
  lastAssistantHash?: string;
  maxInitialNumSteps?: number;
  compactionCount?: number;
  compactionHandled?: string;
  updatedAt?: string;
}

export interface StateDirOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export interface CompactionCheckResult {
  detected: boolean;
  checkpointId?: string;
  previousMax?: number;
}

export function hashText(text: string): string {
  return createHash("sha256").update(text, "utf-8").digest("hex");
}

/**
 * Resolve persistent hook state directory:
 * `${PLUGIN_DATA}/state` when AGY supplies PLUGIN_DATA, else `~/.cache/positronic/agy/state`.
 */
export function getStateDir(opts: StateDirOptions = {}): string {
  const env = opts.env ?? process.env;
  const pluginData = env.PLUGIN_DATA?.trim();
  if (pluginData) {
    return path.join(pluginData, "state");
  }
  const homeDir = opts.homeDir ?? os.homedir();
  return path.join(homeDir, ".cache", "positronic", "agy", "state");
}

export function getStateFilePath(conversationId: string, stateDir: string): string {
  const key = hashText(conversationId || "default");
  return path.join(stateDir, `${key}.json`);
}

export function loadConversationState(
  conversationId: string,
  opts: StateDirOptions & { stateDir?: string } = {},
): ConversationState {
  const dir = opts.stateDir ?? getStateDir(opts);
  const filePath = getStateFilePath(conversationId, dir);
  try {
    const raw = readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<ConversationState>;
    if (parsed && typeof parsed === "object") {
      return {
        conversationId,
        lastUserPromptHash:
          typeof parsed.lastUserPromptHash === "string" ? parsed.lastUserPromptHash : undefined,
        lastAssistantStepIndex:
          typeof parsed.lastAssistantStepIndex === "number"
            ? parsed.lastAssistantStepIndex
            : undefined,
        lastAssistantHash:
          typeof parsed.lastAssistantHash === "string" ? parsed.lastAssistantHash : undefined,
        maxInitialNumSteps:
          typeof parsed.maxInitialNumSteps === "number" ? parsed.maxInitialNumSteps : undefined,
        compactionCount:
          typeof parsed.compactionCount === "number" ? parsed.compactionCount : undefined,
        compactionHandled:
          typeof parsed.compactionHandled === "string" ? parsed.compactionHandled : undefined,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
      };
    }
  } catch {
    // Missing or malformed state file falls back to a clean conversation state.
  }
  return { conversationId };
}

export function saveConversationState(
  state: ConversationState,
  opts: StateDirOptions & { stateDir?: string } = {},
): void {
  const dir = opts.stateDir ?? getStateDir(opts);
  const filePath = getStateFilePath(state.conversationId, dir);
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    mkdirSync(dir, { recursive: true });
    const nextState: ConversationState = {
      ...state,
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(tmpPath, `${JSON.stringify(nextState, null, 2)}\n`, "utf-8");
    renameSync(tmpPath, filePath);
  } catch {
    // State persistence must never block Antigravity hook execution.
  }
}

/**
 * Determine whether `lastUserInput` is new for this conversation and update state when accepted.
 */
export function checkAndRecordUserPrompt(
  state: ConversationState,
  prompt: string | undefined,
): { shouldIngest: boolean; text: string; hash: string } {
  const trimmed = (prompt ?? "").trim();
  if (!trimmed) {
    return { shouldIngest: false, text: "", hash: "" };
  }
  const hash = hashText(trimmed);
  if (state.lastUserPromptHash === hash) {
    return { shouldIngest: false, text: trimmed, hash };
  }
  state.lastUserPromptHash = hash;
  return { shouldIngest: true, text: trimmed, hash };
}

/**
 * Detect a step-count compaction boundary, record a `compactionHandled` watermark,
 * and reset the baseline `maxInitialNumSteps` so post-compaction `injectSteps`
 * fires exactly once per compaction event.
 */
export function checkAndRecordCompaction(
  state: ConversationState,
  initialNumSteps: number | undefined,
  minDrop = DEFAULT_COMPACTION_MIN_DROP,
): CompactionCheckResult {
  if (
    typeof initialNumSteps !== "number" ||
    !Number.isFinite(initialNumSteps) ||
    initialNumSteps < 0
  ) {
    return { detected: false };
  }

  if (state.maxInitialNumSteps === undefined) {
    state.maxInitialNumSteps = initialNumSteps;
    return { detected: false };
  }

  if (initialNumSteps >= state.maxInitialNumSteps) {
    state.maxInitialNumSteps = initialNumSteps;
    return { detected: false };
  }

  const drop = state.maxInitialNumSteps - initialNumSteps;
  if (drop < minDrop) {
    return { detected: false };
  }

  const previousMax = state.maxInitialNumSteps;
  const nextEpoch = (state.compactionCount ?? 0) + 1;
  const checkpointId = `c${nextEpoch}:${previousMax}->${initialNumSteps}`;

  if (state.compactionHandled === checkpointId) {
    state.maxInitialNumSteps = initialNumSteps;
    return { detected: false };
  }

  state.compactionCount = nextEpoch;
  state.compactionHandled = checkpointId;
  // Reset baseline to the compacted step count and clear lastAssistantStepIndex
  // so post-compaction assistant turns (whose step index restarts low) are not skipped.
  state.maxInitialNumSteps = initialNumSteps;
  state.lastAssistantStepIndex = undefined;

  return {
    detected: true,
    checkpointId,
    previousMax,
  };
}
