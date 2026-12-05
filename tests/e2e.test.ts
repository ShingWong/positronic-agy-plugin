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

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parsePaiJson, runPai } from "../src/lib/pai.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "positronic-agy-e2e-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const paiAvailable = runPai(["info", "--json"]).ok;

describe.skipIf(!paiAvailable)("live PAI end-to-end hook lifecycle", () => {
  it("runs init, PreInvocation, Stop, recall, SessionStart wake, and compaction against a real SQLite brain", () => {
    const root = makeTempDir();
    const projectDir = path.join(root, "workspace");
    const pluginDataDir = path.join(root, "plugin-data");
    const logPath = path.join(root, "prune.log");
    const transcriptPath = path.join(root, "transcript.jsonl");
    mkdirSync(projectDir, { recursive: true });

    const env = { ...process.env, PLUGIN_DATA: pluginDataDir };

    // 1. Initialize a real lexical brain via dist/cli.js.
    const initRes = spawnSync(
      process.execPath,
      [
        path.resolve("dist/cli.js"),
        "init",
        "--brain",
        "kairos",
        "--profile",
        "balanced",
        "--embed",
        "lexical",
        "--json",
      ],
      { cwd: projectDir, env, encoding: "utf-8" },
    );
    expect(initRes.status).toBe(0);
    const initData = parsePaiJson<{ ok?: boolean }>(initRes.stdout);
    expect(initData?.ok).toBe(true);

    // 1b. Explicitly enable capture_user (default is false in PAI).
    const capRes = spawnSync(
      process.execPath,
      [path.resolve("dist/cli.js"), "config", "capture_user", "true", "--json"],
      { cwd: projectDir, env, encoding: "utf-8" },
    );
    expect(capRes.status).toBe(0);

    // 2. PreInvocation ingests a user turn and sets high-water mark = 30.
    const pre1 = spawnSync(process.execPath, [path.resolve("dist/hooks/pre-invocation.js")], {
      input: JSON.stringify({
        conversationId: "conv-e2e-1",
        cwd: projectDir,
        workspacePaths: [projectDir],
        invocationNum: 1,
        initialNumSteps: 30,
        lastUserInput: "Architecture note: detached compaction worker keeps PreInvocation fast.",
      }),
      env,
      encoding: "utf-8",
    });
    expect(pre1.status).toBe(0);
    expect(JSON.parse(pre1.stdout.trim())).toEqual({});

    // 3. Stop extracts latest AGY PLANNER_RESPONSE from transcript.jsonl and ingests it.
    writeFileSync(
      transcriptPath,
      `${JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        content: "Confirmed: Phase 3 skills and installer validated cleanly.",
      })}\n`,
      "utf-8",
    );
    const stopRes = spawnSync(process.execPath, [path.resolve("dist/hooks/stop.js")], {
      input: JSON.stringify({
        conversationId: "conv-e2e-1",
        cwd: projectDir,
        workspacePaths: [projectDir],
        transcriptPath,
        terminationReason: "NO_TOOL_CALL",
      }),
      env,
      encoding: "utf-8",
    });
    expect(stopRes.status).toBe(0);
    expect(JSON.parse(stopRes.stdout.trim())).toEqual({});

    // 4. Verify live recall finds the ingested user and assistant memories.
    const recallRes = spawnSync(
      process.execPath,
      [path.resolve("dist/cli.js"), "recall", "detached compaction worker", "--json"],
      { cwd: projectDir, env, encoding: "utf-8" },
    );
    expect(recallRes.status).toBe(0);
    expect(recallRes.stdout).toContain("detached compaction worker");

    // 5. SessionStart runs wake --json and returns a populated systemMessage brief.
    const ssRes = spawnSync(process.execPath, [path.resolve("dist/hooks/session-start.js")], {
      input: JSON.stringify({
        conversationId: "conv-e2e-2",
        cwd: projectDir,
        workspacePaths: [projectDir],
      }),
      env,
      encoding: "utf-8",
    });
    expect(ssRes.status).toBe(0);
    const ssOut = JSON.parse(ssRes.stdout.trim()) as {
      injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }>;
    };
    expect(ssOut.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("kairos");

    // 6. Step-drop compaction fires injectSteps once and resets baseline.
    const preCompact = spawnSync(process.execPath, [path.resolve("dist/hooks/pre-invocation.js")], {
      input: JSON.stringify({
        conversationId: "conv-e2e-1",
        cwd: projectDir,
        workspacePaths: [projectDir],
        invocationNum: 2,
        initialNumSteps: 6,
        lastUserInput: "Resume after compaction",
      }),
      env,
      encoding: "utf-8",
    });
    expect(preCompact.status).toBe(0);
    const preCompactOut = JSON.parse(preCompact.stdout.trim()) as {
      injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }>;
    };
    expect(preCompactOut.injectSteps?.[0]?.systemMessage?.systemMessage).toContain(
      "post-compaction",
    );

    // Subsequent turn in the compacted session must NOT re-emit injectSteps.
    const preNext = spawnSync(process.execPath, [path.resolve("dist/hooks/pre-invocation.js")], {
      input: JSON.stringify({
        conversationId: "conv-e2e-1",
        cwd: projectDir,
        workspacePaths: [projectDir],
        invocationNum: 3,
        initialNumSteps: 8,
        lastUserInput: "Next question",
      }),
      env,
      encoding: "utf-8",
    });
    expect(preNext.status).toBe(0);
    expect(JSON.parse(preNext.stdout.trim())).toEqual({});

    // 7. Run compact-worker.js directly against the live brain and verify prune.log.
    const workerRes = spawnSync(
      process.execPath,
      [
        path.resolve("dist/hooks/compact-worker.js"),
        "--cwd",
        projectDir,
        "--conversation-id",
        "conv-e2e-1",
        "--log-path",
        logPath,
      ],
      { env, encoding: "utf-8" },
    );
    expect(workerRes.status).toBe(0);
    const logText = readFileSync(logPath, "utf-8");
    expect(logText).toContain("prune ok=true conv=conv-e2e-1");
    expect(logText).toContain("consolidate ok=true conv=conv-e2e-1");
  });
});
