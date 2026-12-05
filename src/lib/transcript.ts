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

import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { hashText } from "./state.js";

export const DEFAULT_TAIL_CHUNK_BYTES = 8192;
export const DEFAULT_MAX_SCAN_BYTES = 262144;
export const DEFAULT_RETRY_DELAY_MS = 50;

export interface AssistantTranscriptMessage {
  text: string;
  stepIndex?: number;
  hash: string;
  createdAt?: string;
}

export interface TranscriptReadOptions {
  chunkSize?: number;
  maxBytesToScan?: number;
  afterStepIndex?: number;
  excludeHash?: string;
}

export interface TranscriptRetryOptions extends TranscriptReadOptions {
  retryDelayMs?: number;
}

function extractTextContent(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      if (typeof item === "string") {
        const trimmed = item.trim();
        if (trimmed) parts.push(trimmed);
      } else if (item && typeof item === "object") {
        const block = item as Record<string, unknown>;
        if (block.type === "text" && typeof block.text === "string") {
          const trimmed = block.text.trim();
          if (trimmed) parts.push(trimmed);
        }
      }
    }
    return parts.join("\n").trim();
  }
  return "";
}

/**
 * Extract an assistant visible message from one parsed JSONL transcript record.
 * Supports native AGY records (`type: "PLANNER_RESPONSE"`, `source: "MODEL"`)
 * while skipping tool results (`type: "GENERIC"`), user inputs, and thinking-only
 * tool call steps. Also supports generic `{ role: "assistant", content }` records.
 */
export function extractAssistantFromRecord(record: unknown): AssistantTranscriptMessage | null {
  if (!record || typeof record !== "object") {
    return null;
  }
  const obj = record as Record<string, unknown>;
  const stepIndex =
    typeof obj.step_index === "number"
      ? obj.step_index
      : typeof obj.stepIndex === "number"
        ? obj.stepIndex
        : undefined;
  const createdAt =
    typeof obj.created_at === "string"
      ? obj.created_at
      : typeof obj.createdAt === "string"
        ? obj.createdAt
        : undefined;

  // Native Antigravity transcript format.
  if (typeof obj.type === "string") {
    if (obj.type !== "PLANNER_RESPONSE") {
      return null;
    }
    if (typeof obj.status === "string" && obj.status !== "DONE") {
      return null;
    }
    const text = extractTextContent(obj.content);
    if (!text) {
      return null;
    }
    return {
      text,
      stepIndex,
      hash: hashText(text),
      createdAt,
    };
  }

  // Generic chat JSONL fallback format.
  if (obj.role === "assistant") {
    const text = extractTextContent(obj.content ?? obj.text ?? obj.message);
    if (!text) {
      return null;
    }
    return {
      text,
      stepIndex,
      hash: hashText(text),
      createdAt,
    };
  }

  return null;
}

function isNewerCandidate(
  candidate: AssistantTranscriptMessage,
  opts: TranscriptReadOptions,
): boolean {
  if (opts.afterStepIndex !== undefined && candidate.stepIndex !== undefined) {
    return candidate.stepIndex > opts.afterStepIndex;
  }
  if (opts.excludeHash !== undefined && candidate.hash === opts.excludeHash) {
    return false;
  }
  return true;
}

/**
 * Read the tail of `transcriptPath` backward in ~8 KB chunks, gracefully ignoring
 * incomplete or malformed trailing JSON lines, and return the latest assistant reply.
 */
export function readLatestAssistantFromTail(
  transcriptPath: string | undefined,
  opts: TranscriptReadOptions = {},
): AssistantTranscriptMessage | null {
  if (!transcriptPath) {
    return null;
  }

  const chunkSize = Math.max(256, opts.chunkSize ?? DEFAULT_TAIL_CHUNK_BYTES);
  const maxBytesToScan = Math.max(chunkSize, opts.maxBytesToScan ?? DEFAULT_MAX_SCAN_BYTES);

  let fd: number | null = null;
  try {
    fd = openSync(transcriptPath, "r");
    const fileSize = fstatSync(fd).size;
    if (fileSize <= 0) {
      return null;
    }

    let position = fileSize;
    let bytesScanned = 0;
    let carry: Buffer = Buffer.alloc(0);

    while (position > 0 && bytesScanned < maxBytesToScan) {
      const toRead = Math.min(chunkSize, position, maxBytesToScan - bytesScanned);
      position -= toRead;
      bytesScanned += toRead;

      const chunk = Buffer.allocUnsafe(toRead);
      const bytesRead = readSync(fd, chunk, 0, toRead, position);
      const slice = bytesRead === toRead ? chunk : chunk.subarray(0, bytesRead);
      const combined = carry.length > 0 ? Buffer.concat([slice, carry]) : slice;

      // Split on raw 0x0a newline bytes BEFORE UTF-8 decoding so multi-byte
      // UTF-8 sequences split across the 8 KB chunk boundary are never corrupted.
      let decodeBuf: Buffer;
      if (position > 0 && bytesScanned < maxBytesToScan) {
        const firstNl = combined.indexOf(0x0a);
        if (firstNl === -1) {
          carry = Buffer.from(combined);
          continue;
        }
        carry = Buffer.from(combined.subarray(0, firstNl));
        decodeBuf = combined.subarray(firstNl + 1);
      } else {
        carry = Buffer.alloc(0);
        decodeBuf = combined;
      }

      const lines = decodeBuf.toString("utf-8").split("\n");
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i].trim();
        if (!line) {
          continue;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          // Gracefully ignore partial/truncated or non-JSON lines.
          continue;
        }

        const extracted = extractAssistantFromRecord(parsed);
        if (!extracted) {
          continue;
        }

        // The newest assistant record in the file either satisfies the cursor or
        // tells us a fresher reply has not been flushed yet.
        if (isNewerCandidate(extracted, opts)) {
          return extracted;
        }
        return null;
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors.
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Read the latest assistant message from `transcriptPath`. If no newer message is
 * found on the first pass (for example, the transcript is still flushing), wait
 * `retryDelayMs` (default 50 ms) and retry once before returning null.
 */
export async function readLatestAssistantWithRetry(
  transcriptPath: string | undefined,
  opts: TranscriptRetryOptions = {},
): Promise<AssistantTranscriptMessage | null> {
  const first = readLatestAssistantFromTail(transcriptPath, opts);
  if (first) {
    return first;
  }

  const delayMs = opts.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  if (delayMs > 0) {
    await sleep(delayMs);
  }
  return readLatestAssistantFromTail(transcriptPath, opts);
}
