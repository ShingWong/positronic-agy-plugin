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

import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  extractAssistantFromRecord,
  readLatestAssistantFromTail,
  readLatestAssistantWithRetry,
} from "../src/lib/transcript.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "positronic-agy-transcript-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("extractAssistantFromRecord", () => {
  it("extracts native AGY PLANNER_RESPONSE content and skips tool/user records", () => {
    expect(
      extractAssistantFromRecord({
        step_index: 10,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        content: "hello",
      }),
    ).toBeNull();

    expect(
      extractAssistantFromRecord({
        step_index: 11,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        content: "tool output text",
      }),
    ).toBeNull();

    expect(
      extractAssistantFromRecord({
        step_index: 12,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        thinking: "internal reasoning only",
        tool_calls: [{ name: "read_file" }],
      }),
    ).toBeNull();

    const reply = extractAssistantFromRecord({
      step_index: 13,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-03T15:44:43Z",
      content: "Phase 1 is complete.",
    });
    expect(reply?.text).toBe("Phase 1 is complete.");
    expect(reply?.stepIndex).toBe(13);
  });

  it("extracts generic assistant role records as fallback", () => {
    const reply = extractAssistantFromRecord({
      role: "assistant",
      content: [{ type: "text", text: "Line one" }, { type: "text", text: "Line two" }],
    });
    expect(reply?.text).toBe("Line one\nLine two");
  });
});

describe("readLatestAssistantFromTail", () => {
  it("reads backward across multiple 8 KB chunks and ignores trailing partial JSON", () => {
    const dir = makeTempDir();
    const transcriptPath = path.join(dir, "transcript.jsonl");

    const lines: string[] = [];
    // Populate >24 KB of earlier tool output records so multiple 8 KB chunks are exercised.
    for (let i = 0; i < 15; i += 1) {
      lines.push(
        JSON.stringify({
          step_index: i,
          source: "MODEL",
          type: "GENERIC",
          status: "DONE",
          content: `tool-output-${i}-` + "x".repeat(2000),
        }),
      );
    }
    lines.push(
      JSON.stringify({
        step_index: 16,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        content: "Final verified answer from assistant.",
      }),
    );
    // Add trailing large tool output plus an uncompleted partial JSON line at EOF.
    lines.push(
      JSON.stringify({
        step_index: 17,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        content: "y".repeat(9000),
      }),
    );

    writeFileSync(
      transcriptPath,
      `${lines.join("\n")}\n{"step_index":18,"type":"PLANNER_RESPONSE","content":"unterminated`,
      "utf-8",
    );

    const found = readLatestAssistantFromTail(transcriptPath, { chunkSize: 8192 });
    expect(found?.stepIndex).toBe(16);
    expect(found?.text).toBe("Final verified answer from assistant.");
  });

  it("returns null when the latest assistant step was already ingested", () => {
    const dir = makeTempDir();
    const transcriptPath = path.join(dir, "transcript.jsonl");
    writeFileSync(
      transcriptPath,
      `${JSON.stringify({
        step_index: 20,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        content: "Already saved.",
      })}\n`,
      "utf-8",
    );

    expect(readLatestAssistantFromTail(transcriptPath, { afterStepIndex: 20 })).toBeNull();
  });

  it("preserves multi-byte UTF-8 characters spanning an 8 KB chunk boundary", () => {
    const dir = makeTempDir();
    const transcriptPath = path.join(dir, "utf8-boundary.jsonl");
    // Multi-byte UTF-8 glyphs repeated across >10 KB so a 64-byte chunk boundary splits codepoints.
    const utf8Text = "記憶テスト—".repeat(120) + "END";
    writeFileSync(
      transcriptPath,
      `${JSON.stringify({
        step_index: 7,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        content: utf8Text,
      })}\n`,
      "utf-8",
    );

    const found = readLatestAssistantFromTail(transcriptPath, { chunkSize: 64 });
    expect(found?.stepIndex).toBe(7);
    expect(found?.text).toBe(utf8Text);
    expect(found?.text).not.toContain("\uFFFD");
  });
});

describe("readLatestAssistantWithRetry", () => {
  it("retries once after ~50 ms and picks up a delayed transcript flush", async () => {
    const dir = makeTempDir();
    const transcriptPath = path.join(dir, "transcript.jsonl");
    writeFileSync(
      transcriptPath,
      `${JSON.stringify({
        step_index: 5,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        content: "Old reply",
      })}\n`,
      "utf-8",
    );

    setTimeout(() => {
      appendFileSync(
        transcriptPath,
        `${JSON.stringify({
          step_index: 6,
          source: "MODEL",
          type: "PLANNER_RESPONSE",
          status: "DONE",
          content: "Freshly flushed reply",
        })}\n`,
        "utf-8",
      );
    }, 15);

    const found = await readLatestAssistantWithRetry(transcriptPath, {
      afterStepIndex: 5,
      retryDelayMs: 50,
    });
    expect(found?.stepIndex).toBe(6);
    expect(found?.text).toBe("Freshly flushed reply");
  });
});
