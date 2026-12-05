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

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type ConversationState,
  checkAndRecordCompaction,
  checkAndRecordUserPrompt,
  getStateDir,
  getStateFilePath,
  loadConversationState,
  saveConversationState,
} from "../src/lib/state.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "positronic-agy-state-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("state storage", () => {
  it("resolves PLUGIN_DATA/state first, then ~/.cache/positronic/agy/state", () => {
    expect(getStateDir({ env: { PLUGIN_DATA: "/data/plugin" }, homeDir: "/home/example" })).toBe(
      path.join("/data/plugin", "state"),
    );
    expect(getStateDir({ env: {}, homeDir: "/home/example" })).toBe(
      path.join("/home/example", ".cache", "positronic", "agy", "state"),
    );
  });

  it("persists state atomically and recovers cleanly from corrupt files", () => {
    const dir = makeTempDir();
    const state = loadConversationState("conv-1", { stateDir: dir });
    state.maxInitialNumSteps = 12;
    state.compactionHandled = "c1:30->12";
    saveConversationState(state, { stateDir: dir });

    const reloaded = loadConversationState("conv-1", { stateDir: dir });
    expect(reloaded.maxInitialNumSteps).toBe(12);
    expect(reloaded.compactionHandled).toBe("c1:30->12");

    writeFileSync(getStateFilePath("conv-1", dir), "{corrupt", "utf-8");
    const recovered = loadConversationState("conv-1", { stateDir: dir });
    expect(recovered).toEqual({ conversationId: "conv-1" });
  });
});

describe("checkAndRecordUserPrompt", () => {
  it("deduplicates repeated prompts within a turn and accepts new prompts", () => {
    const state = { conversationId: "conv-2" };
    expect(checkAndRecordUserPrompt(state, "   ").shouldIngest).toBe(false);

    const first = checkAndRecordUserPrompt(state, "Implement Phase 1");
    expect(first.shouldIngest).toBe(true);

    const repeat = checkAndRecordUserPrompt(state, "Implement Phase 1");
    expect(repeat.shouldIngest).toBe(false);

    const next = checkAndRecordUserPrompt(state, "Run unit tests");
    expect(next.shouldIngest).toBe(true);
  });
});

describe("checkAndRecordCompaction", () => {
  it("fires exactly once per compaction boundary and resets the baseline", () => {
    const state: ConversationState = { conversationId: "conv-3" };

    // Normal climbing steps do not trigger compaction.
    expect(checkAndRecordCompaction(state, 5).detected).toBe(false);
    expect(checkAndRecordCompaction(state, 18).detected).toBe(false);
    expect(checkAndRecordCompaction(state, 40).detected).toBe(false);
    expect(state.maxInitialNumSteps).toBe(40);

    // 1-step jitter below minDrop (2) does not trigger compaction.
    expect(checkAndRecordCompaction(state, 39).detected).toBe(false);

    // Compaction drops steps from 40 to 6 -> fires once, records watermark, resets baseline.
    state.lastAssistantStepIndex = 38;
    const compacted = checkAndRecordCompaction(state, 6);
    expect(compacted).toEqual({
      detected: true,
      checkpointId: "c1:40->6",
      previousMax: 40,
    });
    expect(state.compactionHandled).toBe("c1:40->6");
    expect(state.compactionCount).toBe(1);
    expect(state.maxInitialNumSteps).toBe(6);
    expect(state.lastAssistantStepIndex).toBeUndefined();

    // Subsequent invocations in the compacted session must NOT re-trigger injection.
    expect(checkAndRecordCompaction(state, 6).detected).toBe(false);
    expect(checkAndRecordCompaction(state, 7).detected).toBe(false);
    expect(checkAndRecordCompaction(state, 14).detected).toBe(false);
    expect(checkAndRecordCompaction(state, 30).detected).toBe(false);
    expect(state.compactionCount).toBe(1);

    // A genuinely new second compaction fires once with a new watermark.
    const second = checkAndRecordCompaction(state, 5);
    expect(second).toEqual({
      detected: true,
      checkpointId: "c2:30->5",
      previousMax: 30,
    });
    expect(state.compactionHandled).toBe("c2:30->5");
    expect(state.compactionCount).toBe(2);
    expect(state.maxInitialNumSteps).toBe(5);
  });
});
