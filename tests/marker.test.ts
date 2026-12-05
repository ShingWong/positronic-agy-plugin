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

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  MARKER_MAX_CHARS,
  composeConsolidationMarker,
  runCompactionPass,
} from "../src/lib/marker.js";
import type { PaiJsonResult } from "../src/lib/pai.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "positronic-agy-marker-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function okJson<T>(data: T): PaiJsonResult<T> {
  return {
    ok: true,
    data,
    raw: { ok: true, status: 0, stdout: JSON.stringify(data), stderr: "" },
  };
}

describe("composeConsolidationMarker", () => {
  it("joins recent anchors and object names and enforces the 1000-char cap", () => {
    const marker = composeConsolidationMarker({
      runJson: <T,>(args: string[]) => {
        const sql = args[2] ?? "";
        if (sql.includes("FROM episode")) {
          return okJson({
            results: [{ t: "Switched compaction to detached worker" }, { t: "Added logo.svg" }],
          } as T);
        }
        return okJson({
          results: [{ canonical_name: "positronic-agy-plugin" }, { canonical_name: "kairos" }],
        } as T);
      },
    });
    expect(marker).toBe(
      "Switched compaction to detached worker | Added logo.svg objects: positronic-agy-plugin, kairos",
    );

    const longMarker = composeConsolidationMarker({
      runJson: <T,>(args: string[]) => {
        const sql = args[2] ?? "";
        if (sql.includes("FROM episode")) {
          return okJson({ results: [{ t: "z".repeat(1500) }] } as T);
        }
        return okJson({ results: [] } as T);
      },
    });
    expect(longMarker).toHaveLength(MARKER_MAX_CHARS);
  });

  it("returns fallback text when no anchors exist", () => {
    const marker = composeConsolidationMarker({
      fallback: "session compacted conv-9",
      runJson: <T,>() => okJson({ results: [] } as T),
    });
    expect(marker).toBe("session compacted conv-9");
  });
});

describe("runCompactionPass", () => {
  it("runs prune and consolidate and appends entries to prune.log", () => {
    const dir = makeTempDir();
    const logPath = path.join(dir, "prune.log");
    const calls: string[][] = [];

    const result = runCompactionPass({
      conversationId: "conv-7",
      logPath,
      runJson: <T,>(args: string[]) => {
        calls.push(args);
        if (args[0] === "prune") {
          return okJson({ ok: true, scanned: 12, expired: 2 } as T);
        }
        if (args[0] === "query" && (args[2] ?? "").includes("FROM episode")) {
          return okJson({ results: [{ t: "Key decision recorded" }] } as T);
        }
        if (args[0] === "query") {
          return okJson({ results: [{ canonical_name: "positronic-agy-plugin" }] } as T);
        }
        return okJson({ ok: true, tau: 42.1, episode_id: "ep-1" } as T);
      },
    });

    expect(result.pruned).toBe(true);
    expect(result.consolidated).toBe(true);
    expect(calls.map((c) => c[0])).toEqual(["prune", "query", "query", "consolidate"]);

    const logText = readFileSync(logPath, "utf-8");
    expect(logText).toContain("prune ok=true conv=conv-7");
    expect(logText).toContain("consolidate ok=true conv=conv-7");
  });

  it("skips prune and consolidate when live: false in .positronic/config.json", () => {
    const dir = makeTempDir();
    mkdirSync(path.join(dir, ".positronic"), { recursive: true });
    writeFileSync(
      path.join(dir, ".positronic", "config.json"),
      JSON.stringify({ live: false }),
      "utf-8",
    );
    const calls: string[][] = [];
    const result = runCompactionPass({
      cwd: dir,
      conversationId: "conv-off",
      runJson: <T,>(args: string[]) => {
        calls.push(args);
        return okJson({ ok: true } as T);
      },
    });
    expect(result.pruned).toBe(false);
    expect(result.consolidated).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
